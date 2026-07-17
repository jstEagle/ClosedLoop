import { AgentRuntimeError } from "./errors.js";
import { AgentEventEmitter, isRecord, JsonLineDecoder } from "./events.js";
import {
  assertTaskMatchesProvider,
  requireApiKeyCredential,
  requireSecureSandbox,
} from "./security.js";
import type {
  AgentEventInput,
  AgentExecutionContext,
  AgentExecutionResult,
  AgentProviderId,
  AgentTask,
  AgentUsage,
  SandboxCommand,
  SandboxProcessResult,
} from "./types.js";

const MAX_STDERR_LENGTH = 16_000;

export interface CliParserSnapshot {
  readonly providerRunId?: string;
  readonly summary?: string;
  readonly usage?: AgentUsage;
  readonly errorMessage?: string;
}

export interface CliStreamParser {
  consume(
    value: Record<string, unknown>,
    emit: (event: AgentEventInput) => Promise<void>,
  ): Promise<void>;
  snapshot(): CliParserSnapshot;
}

export interface RunCliProviderOptions {
  readonly provider: Exclude<AgentProviderId, "cursor" | "scripted">;
  readonly task: AgentTask;
  readonly context: AgentExecutionContext;
  readonly executable: string;
  readonly args: readonly string[];
  readonly credentialEnvironmentVariable: "ANTHROPIC_API_KEY" | "CODEX_API_KEY";
  readonly parser: CliStreamParser;
}

export async function runCliProvider(
  options: RunCliProviderOptions,
): Promise<AgentExecutionResult> {
  const { context, provider, task } = options;
  assertTaskMatchesProvider(task, provider);
  const credential = requireApiKeyCredential(task, provider);
  const sandbox = requireSecureSandbox(context.sandbox);
  const events = new AgentEventEmitter({
    jobId: task.id,
    provider,
    ...(context.onEvent ? { onEvent: context.onEvent } : {}),
  });
  await events.emit({ type: "run.started" });

  const decoder = new JsonLineDecoder();
  let stderr = "";
  let invalidOutput: string | undefined;
  let parsing = Promise.resolve();

  const consumeLine = async (line: string): Promise<void> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new AgentRuntimeError(
        "INVALID_PROVIDER_OUTPUT",
        `${provider} emitted a non-JSON line in structured output mode`,
      );
    }
    if (!isRecord(parsed) || typeof parsed.type !== "string") {
      throw new AgentRuntimeError(
        "INVALID_PROVIDER_OUTPUT",
        `${provider} emitted an invalid structured event`,
      );
    }
    await options.parser.consume(parsed, (event) => events.emit(event).then(() => undefined));
  };

  const command: SandboxCommand = {
    executable: options.executable,
    args: options.args,
    cwd: "workspace",
    secretEnvironment: {
      [options.credentialEnvironmentVariable]: credential.secret,
    },
    network: { policy: "provider_api_only", provider },
  };

  let processResult: SandboxProcessResult;
  try {
    processResult = await sandbox.execute(command, {
      ...(context.signal ? { signal: context.signal } : {}),
      onOutput: (output) => {
        if (output.type === "stderr") {
          stderr = `${stderr}${output.data}`.slice(-MAX_STDERR_LENGTH);
          return;
        }
        try {
          for (const line of decoder.push(output.data)) {
            parsing = parsing.then(() => consumeLine(line));
          }
        } catch (error) {
          invalidOutput = error instanceof Error ? error.message : "Invalid provider output";
        }
      },
    });

    for (const line of decoder.finish()) {
      parsing = parsing.then(() => consumeLine(line));
    }
    await parsing;
  } catch (error) {
    if (error instanceof AgentRuntimeError) throw error;
    const message = error instanceof Error ? error.message : "Sandbox execution failed";
    const summary = `Sandbox execution failed: ${message}`;
    await events.emit({ type: "run.completed", status: "failed", summary });
    return {
      jobId: task.id,
      provider,
      status: "failed",
      summary,
      error: { code: "SANDBOX_EXECUTION_FAILED", message, retryable: true },
      trust: "untrusted",
    };
  }

  if (invalidOutput) {
    throw new AgentRuntimeError("INVALID_PROVIDER_OUTPUT", invalidOutput);
  }

  const snapshot = options.parser.snapshot();
  if (context.signal?.aborted) {
    const summary = "Agent execution was cancelled";
    await events.emit({ type: "run.completed", status: "cancelled", summary });
    return {
      jobId: task.id,
      provider,
      status: "cancelled",
      ...(snapshot.providerRunId ? { providerRunId: snapshot.providerRunId } : {}),
      summary,
      ...(snapshot.usage ? { usage: snapshot.usage } : {}),
      trust: "untrusted",
    };
  }

  const failureMessage =
    snapshot.errorMessage ??
    (processResult.exitCode === 0
      ? undefined
      : stderr.trim() || `${provider} exited with code ${processResult.exitCode}`);
  if (failureMessage) {
    const summary = truncate(failureMessage, 2_000);
    await events.emit({ type: "run.completed", status: "failed", summary });
    return {
      jobId: task.id,
      provider,
      status: "failed",
      ...(snapshot.providerRunId ? { providerRunId: snapshot.providerRunId } : {}),
      summary,
      ...(snapshot.usage ? { usage: snapshot.usage } : {}),
      error: {
        code: snapshot.errorMessage ? "PROVIDER_REPORTED_FAILURE" : "PROVIDER_EXIT_NONZERO",
        message: summary,
        retryable: true,
      },
      trust: "untrusted",
    };
  }

  const patch = await sandbox.capturePatch(task.repository.baseRevision);
  if (patch.baseRevision !== task.repository.baseRevision || patch.trust !== "untrusted") {
    throw new AgentRuntimeError(
      "INVALID_PROVIDER_OUTPUT",
      "Sandbox returned a patch for a different base revision or trust level",
    );
  }
  await events.emit({
    type: "workspace.patch",
    changedFiles: patch.changedFiles,
    sha256: patch.sha256,
  });

  const summary = truncate(snapshot.summary?.trim() || "Agent completed successfully", 16_000);
  await events.emit({ type: "run.completed", status: "succeeded", summary });
  return {
    jobId: task.id,
    provider,
    status: "succeeded",
    ...(snapshot.providerRunId ? { providerRunId: snapshot.providerRunId } : {}),
    summary,
    patch,
    ...(snapshot.usage ? { usage: snapshot.usage } : {}),
    trust: "untrusted",
  };
}

export function truncate(value: string, maximumLength: number): string {
  return value.length <= maximumLength ? value : `${value.slice(0, maximumLength - 1)}…`;
}
