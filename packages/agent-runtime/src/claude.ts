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

export const claudeCapabilities = {
  provider: "claude",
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

export interface ClaudeCliProviderOptions {
  readonly executable?: string;
  readonly maxTurns?: number;
}

export class ClaudeCliProvider implements AgentProvider {
  readonly id = "claude" as const;
  readonly capabilities = claudeCapabilities;
  private readonly executable: string;
  private readonly maxTurns: number;

  constructor(options: ClaudeCliProviderOptions = {}) {
    this.executable = options.executable ?? "claude";
    this.maxTurns = options.maxTurns ?? 50;
    if (!Number.isInteger(this.maxTurns) || this.maxTurns < 1) {
      throw new Error("Claude maxTurns must be a positive integer");
    }
  }

  execute(task: AgentTask, context: AgentExecutionContext): Promise<AgentExecutionResult> {
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--safe-mode",
      "--strict-mcp-config",
      "--no-chrome",
      "--tools",
      "Bash,Edit,Read,Glob,Grep,Write",
      "--disallowedTools",
      "mcp__*",
      "--permission-mode",
      "bypassPermissions",
      "--max-turns",
      String(this.maxTurns),
      ...(task.model ? ["--model", task.model] : []),
      buildRepairPrompt(task),
    ];

    return runCliProvider({
      provider: "claude",
      task,
      context,
      executable: this.executable,
      args,
      credentialEnvironmentVariable: "ANTHROPIC_API_KEY",
      parser: new ClaudeStreamJsonParser(),
    });
  }
}

class ClaudeStreamJsonParser implements CliStreamParser {
  private providerRunId: string | undefined;
  private summary: string | undefined;
  private usage: AgentUsage | undefined;
  private errorMessage: string | undefined;

  async consume(
    event: Record<string, unknown>,
    emit: (event: AgentEventInput) => Promise<void>,
  ): Promise<void> {
    const type = event.type;
    const sessionId = optionalString(event.session_id);
    if (sessionId) this.providerRunId = sessionId;

    if (type === "system") return;
    if (type === "assistant") {
      await this.consumeAssistantMessage(event.message, emit);
      return;
    }
    if (type === "user") {
      await this.consumeToolResults(event.message, emit);
      return;
    }
    if (type !== "result") return;

    const result = optionalString(event.result);
    if (result) {
      this.summary = truncate(result, 16_000);
      await emit({ type: "provider.message", text: truncate(result, 64_000) });
    }
    this.usage = parseClaudeUsage(event);
    if (event.is_error === true || event.subtype !== "success") {
      this.errorMessage = result ?? optionalString(event.subtype) ?? "Claude reported an error";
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

  private async consumeAssistantMessage(
    message: unknown,
    emit: (event: AgentEventInput) => Promise<void>,
  ): Promise<void> {
    if (!isRecord(message) || !Array.isArray(message.content)) {
      throw new Error("assistant.message.content must be an array");
    }
    for (const content of message.content) {
      if (!isRecord(content)) continue;
      if (content.type === "text" && typeof content.text === "string") {
        this.summary = truncate(content.text, 16_000);
        await emit({ type: "provider.message", text: truncate(content.text, 64_000) });
      } else if (content.type === "thinking" && typeof content.thinking === "string") {
        await emit({ type: "provider.thinking", text: truncate(content.thinking, 64_000) });
      } else if (
        content.type === "tool_use" &&
        typeof content.id === "string" &&
        typeof content.name === "string"
      ) {
        await emit({
          type: "tool.started",
          toolCallId: content.id,
          name: content.name,
          ...(content.input === undefined ? {} : { input: content.input }),
        });
      }
    }
  }

  private async consumeToolResults(
    message: unknown,
    emit: (event: AgentEventInput) => Promise<void>,
  ): Promise<void> {
    if (!isRecord(message) || !Array.isArray(message.content)) return;
    for (const content of message.content) {
      if (!isRecord(content) || content.type !== "tool_result") continue;
      const toolCallId = optionalString(content.tool_use_id);
      if (!toolCallId) throw new Error("tool_result.tool_use_id must be a string");
      await emit({
        type: "tool.completed",
        toolCallId,
        ...(content.content === undefined ? {} : { output: content.content }),
        failed: content.is_error === true,
      });
    }
  }
}

function parseClaudeUsage(event: Record<string, unknown>): AgentUsage {
  const usage = isRecord(event.usage) ? event.usage : {};
  const inputTokens = optionalFiniteNumber(usage.input_tokens);
  const cachedInputTokens = optionalFiniteNumber(usage.cache_read_input_tokens);
  const outputTokens = optionalFiniteNumber(usage.output_tokens);
  const costUsd = optionalFiniteNumber(event.total_cost_usd);
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}
