import { AgentEventEmitter, deterministicTimestamp } from "./events.js";
import { assertTaskMatchesProvider } from "./security.js";
import type {
  AgentExecutionContext,
  AgentExecutionResult,
  AgentProvider,
  AgentUsage,
  PatchArtifact,
  ProviderCapabilities,
} from "./types.js";

export const scriptedCapabilities = {
  provider: "scripted",
  availability: "available",
  executionLocation: "none",
  requiresIsolatedSandbox: false,
  acceptsApiKey: false,
  acceptsConsumerOAuth: false,
  streamsEvents: true,
  supportsCancellation: false,
  supportsFollowUp: false,
  publishing: "none",
  producesPatchArtifact: true,
} as const satisfies ProviderCapabilities;

export interface ScriptedProviderOptions {
  readonly summary?: string;
  readonly messages?: readonly string[];
  readonly status?: AgentExecutionResult["status"];
  readonly patch?: Omit<PatchArtifact, "baseRevision" | "trust">;
  readonly usage?: AgentUsage;
  readonly error?: AgentExecutionResult["error"];
}

/** Deterministic, side-effect-free provider for workflow and API end-to-end tests. */
export class ScriptedAgentProvider implements AgentProvider {
  readonly id = "scripted" as const;
  readonly capabilities = scriptedCapabilities;

  constructor(private readonly options: ScriptedProviderOptions = {}) {}

  async execute(
    task: Parameters<AgentProvider["execute"]>[0],
    context: AgentExecutionContext,
  ): Promise<AgentExecutionResult> {
    assertTaskMatchesProvider(task, this.id);
    const events = new AgentEventEmitter({
      jobId: task.id,
      provider: this.id,
      ...(context.onEvent ? { onEvent: context.onEvent } : {}),
      timestampForSequence: deterministicTimestamp,
    });
    await events.emit({ type: "run.started", providerRunId: `scripted:${task.id}` });
    for (const text of this.options.messages ?? []) {
      await events.emit({ type: "provider.message", text });
    }

    const patch = this.options.patch
      ? {
          ...this.options.patch,
          baseRevision: task.repository.baseRevision,
          trust: "untrusted" as const,
        }
      : undefined;
    if (patch) {
      await events.emit({
        type: "workspace.patch",
        changedFiles: patch.changedFiles,
        sha256: patch.sha256,
      });
    }

    const status = this.options.status ?? "succeeded";
    const summary = this.options.summary ?? "Scripted provider completed";
    await events.emit({ type: "run.completed", status, summary });
    return {
      jobId: task.id,
      provider: this.id,
      status,
      providerRunId: `scripted:${task.id}`,
      summary,
      ...(patch ? { patch } : {}),
      ...(this.options.usage ? { usage: this.options.usage } : {}),
      ...(this.options.error ? { error: this.options.error } : {}),
      trust: "untrusted",
    };
  }
}
