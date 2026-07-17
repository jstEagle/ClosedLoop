import { ClaudeCliProvider } from "./claude.js";
import { CodexCliProvider } from "./codex.js";
import { AgentRuntimeError } from "./errors.js";
import { ScriptedAgentProvider } from "./scripted.js";
import { requireSecureSandbox } from "./security.js";
import type {
  AgentExecutionContext,
  AgentExecutionResult,
  AgentProvider,
  AgentProviderId,
  AgentTask,
  ProviderCapabilities,
} from "./types.js";

const MAX_PROMPT_LENGTH = 128_000;

export class AgentRuntime {
  private readonly providers = new Map<AgentProviderId, AgentProvider>();

  constructor(providers: readonly AgentProvider[]) {
    for (const provider of providers) {
      if (this.providers.has(provider.id)) {
        throw new Error(`Duplicate agent provider: ${provider.id}`);
      }
      this.providers.set(provider.id, provider);
    }
  }

  capabilities(): readonly ProviderCapabilities[] {
    return [...this.providers.values()].map((provider) => provider.capabilities);
  }

  capability(provider: AgentProviderId): ProviderCapabilities {
    return this.requireProvider(provider).capabilities;
  }

  execute(task: AgentTask, context: AgentExecutionContext = {}): Promise<AgentExecutionResult> {
    validateTask(task);
    const provider = this.requireProvider(task.provider);
    const capabilities = provider.capabilities;
    if (capabilities.availability !== "available") {
      throw new AgentRuntimeError(
        "PROVIDER_POLICY_BLOCKED",
        capabilities.unavailableReason ?? `${task.provider} is not available`,
      );
    }
    if (capabilities.requiresIsolatedSandbox) requireSecureSandbox(context.sandbox);
    return provider.execute(task, context);
  }

  private requireProvider(provider: AgentProviderId): AgentProvider {
    const registered = this.providers.get(provider);
    if (!registered) {
      throw new AgentRuntimeError("PROVIDER_NOT_FOUND", `No provider registered for ${provider}`);
    }
    return registered;
  }
}

export interface DefaultAgentRuntimeOptions {
  readonly additionalProviders?: readonly AgentProvider[];
  readonly claude?: ConstructorParameters<typeof ClaudeCliProvider>[0];
  readonly codex?: ConstructorParameters<typeof CodexCliProvider>[0];
  readonly cursor?: AgentProvider;
  readonly scripted?: ConstructorParameters<typeof ScriptedAgentProvider>[0];
}

export function createDefaultAgentRuntime(options: DefaultAgentRuntimeOptions = {}): AgentRuntime {
  const providers: AgentProvider[] = [
    new CodexCliProvider(options.codex),
    new ClaudeCliProvider(options.claude),
    options.cursor ?? policyBlockedCursorProvider,
    new ScriptedAgentProvider(options.scripted),
    ...(options.additionalProviders ?? []),
  ];
  return new AgentRuntime(providers);
}

const policyBlockedCursorProvider: AgentProvider = {
  id: "cursor",
  capabilities: {
    provider: "cursor",
    availability: "policy_blocked",
    unavailableReason:
      "Cursor Cloud agents publish branches with direct repository write access; ClosedLoop requires a separate integration to own publishing",
    executionLocation: "provider_cloud",
    requiresIsolatedSandbox: false,
    acceptsApiKey: true,
    acceptsConsumerOAuth: false,
    streamsEvents: true,
    supportsCancellation: true,
    supportsFollowUp: true,
    publishing: "provider_managed",
    producesPatchArtifact: false,
  },
  async execute(): Promise<never> {
    throw new AgentRuntimeError(
      "PROVIDER_POLICY_BLOCKED",
      "Cursor Cloud execution is disabled because it grants the agent repository write access",
    );
  },
};

function validateTask(task: AgentTask): void {
  if (!task.id.trim()) throw new Error("Agent task id is required");
  if (!task.prompt.trim()) throw new Error("Agent task prompt is required");
  if (task.prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`Agent task prompt exceeds ${MAX_PROMPT_LENGTH} characters`);
  }
  if (!task.repository.baseRevision.trim()) {
    throw new Error("Agent task base revision is required");
  }
}
