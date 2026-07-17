import type { CliParserSnapshot, CliStreamParser } from "./cli-runner.js";
import { runCliProvider, truncate } from "./cli-runner.js";
import { isRecord, optionalFiniteNumber, optionalString } from "./events.js";
import { buildRepairPrompt } from "./prompt.js";
import type {
  AgentEventInput,
  AgentExecutionContext,
  AgentExecutionResult,
  AgentProvider,
  AgentTask,
  AgentUsage,
  ProviderCapabilities,
} from "./types.js";

export const codexCapabilities = {
  provider: "codex",
  availability: "available",
  executionLocation: "isolated_job",
  requiresIsolatedSandbox: true,
  acceptsApiKey: true,
  acceptsConsumerOAuth: false,
  streamsEvents: true,
  supportsCancellation: true,
  supportsFollowUp: false,
  publishing: "external_integration_only",
  producesPatchArtifact: true,
} as const satisfies ProviderCapabilities;

export interface CodexCliProviderOptions {
  readonly executable?: string;
}

export class CodexCliProvider implements AgentProvider {
  readonly id = "codex" as const;
  readonly capabilities = codexCapabilities;
  private readonly executable: string;

  constructor(options: CodexCliProviderOptions = {}) {
    this.executable = options.executable ?? "codex";
  }

  execute(task: AgentTask, context: AgentExecutionContext): Promise<AgentExecutionResult> {
    const args = [
      "exec",
      "--ephemeral",
      "--json",
      "--sandbox",
      "workspace-write",
      "--ask-for-approval",
      "never",
      "--ignore-user-config",
      "--ignore-rules",
      "--strict-config",
      "--config",
      "sandbox_workspace_write.network_access=false",
      "--config",
      'shell_environment_policy.inherit="core"',
      "--config",
      "shell_environment_policy.ignore_default_excludes=false",
      ...(task.model ? ["--model", task.model] : []),
      buildRepairPrompt(task),
    ];

    return runCliProvider({
      provider: "codex",
      task,
      context,
      executable: this.executable,
      args,
      credentialEnvironmentVariable: "CODEX_API_KEY",
      parser: new CodexJsonlParser(),
    });
  }
}

class CodexJsonlParser implements CliStreamParser {
  private providerRunId: string | undefined;
  private summary: string | undefined;
  private usage: AgentUsage | undefined;
  private errorMessage: string | undefined;

  async consume(
    event: Record<string, unknown>,
    emit: (event: AgentEventInput) => Promise<void>,
  ): Promise<void> {
    const type = event.type;
    if (type === "thread.started") {
      this.providerRunId = requiredString(event.thread_id, "thread.started.thread_id");
      return;
    }
    if (type === "turn.completed") {
      if (isRecord(event.usage)) this.usage = parseCodexUsage(event.usage);
      return;
    }
    if (type === "turn.failed") {
      this.errorMessage = extractErrorMessage(event) ?? "Codex turn failed";
      return;
    }
    if (type === "error") {
      this.errorMessage = extractErrorMessage(event) ?? "Codex reported an error";
      return;
    }
    if (type !== "item.started" && type !== "item.completed" && type !== "item.updated") {
      return;
    }

    const item = event.item;
    if (!isRecord(item)) throw new Error(`${type}.item must be an object`);
    const itemType = requiredString(item.type, `${type}.item.type`);
    const itemId = optionalString(item.id) ?? `${itemType}-unknown`;
    const completed = type === "item.completed";

    if (itemType === "agent_message" && completed) {
      const text = requiredString(item.text, `${type}.item.text`);
      this.summary = truncate(text, 16_000);
      await emit({ type: "provider.message", text: truncate(text, 64_000) });
      return;
    }

    if (itemType === "command_execution") {
      if (!completed) {
        await emit({
          type: "tool.started",
          toolCallId: itemId,
          name: "command_execution",
          ...(optionalString(item.command)
            ? { input: { command: truncate(optionalString(item.command) ?? "", 8_000) } }
            : {}),
        });
        return;
      }
      const exitCode = optionalFiniteNumber(item.exit_code);
      const output = optionalString(item.aggregated_output) ?? optionalString(item.output);
      await emit({
        type: "tool.completed",
        toolCallId: itemId,
        name: "command_execution",
        ...(output ? { output: truncate(output, 16_000) } : {}),
        failed: item.status === "failed" || (exitCode !== undefined && exitCode !== 0),
      });
      return;
    }

    if (itemType === "mcp_tool_call" || itemType === "web_search" || itemType === "file_change") {
      const name = optionalString(item.name) ?? itemType;
      if (!completed) {
        await emit({ type: "tool.started", toolCallId: itemId, name });
      } else {
        await emit({
          type: "tool.completed",
          toolCallId: itemId,
          name,
          failed: item.status === "failed",
        });
      }
    }
  }

  snapshot(): CliParserSnapshot {
    return {
      ...(this.providerRunId ? { providerRunId: this.providerRunId } : {}),
      ...(this.summary ? { summary: this.summary } : {}),
      ...(this.usage ? { usage: this.usage } : {}),
      ...(this.errorMessage ? { errorMessage: this.errorMessage } : {}),
    };
  }
}

function parseCodexUsage(usage: Record<string, unknown>): AgentUsage {
  const inputTokens = optionalFiniteNumber(usage.input_tokens);
  const cachedInputTokens = optionalFiniteNumber(usage.cached_input_tokens);
  const outputTokens = optionalFiniteNumber(usage.output_tokens);
  const reasoningOutputTokens = optionalFiniteNumber(usage.reasoning_output_tokens);
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(reasoningOutputTokens !== undefined ? { reasoningOutputTokens } : {}),
  };
}

function extractErrorMessage(event: Record<string, unknown>): string | undefined {
  if (typeof event.message === "string") return event.message;
  if (isRecord(event.error) && typeof event.error.message === "string") return event.error.message;
  return undefined;
}

function requiredString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string`);
  }
  return value;
}
