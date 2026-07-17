export type AgentProviderId = "claude" | "codex" | "cursor" | "scripted";

export type AgentRole =
  | "diagnostician"
  | "implementer"
  | "reviewer"
  | "security_reviewer"
  | "test_author";

export interface SecretReference {
  /** Opaque identifier understood only by a secret broker or sandbox service. */
  readonly id: string;
  readonly version?: string;
}

export interface ApiKeyCredential {
  readonly kind: "api_key";
  /** The key value must never be placed in this object. */
  readonly secret: SecretReference;
}

export type ProviderCredential = ApiKeyCredential;

export interface RepositorySnapshot {
  /** Immutable revision from which a patch must be calculated. */
  readonly baseRevision: string;
  /** Workspace-relative checkout directory inside the isolated job. */
  readonly workspaceDirectory?: string;
}

export interface AgentTask {
  readonly id: string;
  readonly provider: AgentProviderId;
  readonly role: AgentRole;
  readonly prompt: string;
  readonly repository: RepositorySnapshot;
  readonly model?: string;
  readonly credential?: ProviderCredential;
}

export type ProviderAvailability = "available" | "policy_blocked" | "not_implemented";
export type ProviderExecutionLocation = "isolated_job" | "none" | "provider_cloud";
export type ProviderPublishingControl = "external_integration_only" | "none" | "provider_managed";

export interface ProviderCapabilities {
  readonly provider: AgentProviderId;
  readonly availability: ProviderAvailability;
  readonly unavailableReason?: string;
  readonly executionLocation: ProviderExecutionLocation;
  readonly requiresIsolatedSandbox: boolean;
  readonly acceptsApiKey: boolean;
  readonly acceptsConsumerOAuth: false;
  readonly streamsEvents: boolean;
  readonly supportsCancellation: boolean;
  readonly supportsFollowUp: boolean;
  readonly publishing: ProviderPublishingControl;
  readonly producesPatchArtifact: boolean;
}

export interface ChangedFile {
  readonly path: string;
  readonly status: "added" | "copied" | "deleted" | "modified" | "renamed";
  readonly previousPath?: string;
}

export interface PatchArtifact {
  readonly baseRevision: string;
  readonly unifiedDiff: string;
  readonly changedFiles: readonly ChangedFile[];
  readonly sha256: string;
  /** Repository and model output are untrusted until later review steps approve them. */
  readonly trust: "untrusted";
}

export interface AgentUsage {
  readonly inputTokens?: number;
  readonly cachedInputTokens?: number;
  readonly outputTokens?: number;
  readonly reasoningOutputTokens?: number;
  readonly costUsd?: number;
}

export interface AgentExecutionError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

export interface AgentExecutionResult {
  readonly jobId: string;
  readonly provider: AgentProviderId;
  readonly status: "cancelled" | "failed" | "succeeded";
  readonly providerRunId?: string;
  readonly summary: string;
  readonly patch?: PatchArtifact;
  readonly usage?: AgentUsage;
  readonly error?: AgentExecutionError;
  readonly trust: "untrusted";
}

interface AgentEventBase {
  readonly jobId: string;
  readonly provider: AgentProviderId;
  readonly sequence: number;
  readonly occurredAt: string;
}

export type AgentEvent =
  | (AgentEventBase & {
      readonly type: "run.started";
      readonly providerRunId?: string;
    })
  | (AgentEventBase & {
      readonly type: "provider.message";
      readonly text: string;
    })
  | (AgentEventBase & {
      readonly type: "provider.thinking";
      readonly text: string;
    })
  | (AgentEventBase & {
      readonly type: "tool.started";
      readonly toolCallId: string;
      readonly name: string;
      readonly input?: unknown;
    })
  | (AgentEventBase & {
      readonly type: "tool.completed";
      readonly toolCallId: string;
      readonly name?: string;
      readonly output?: unknown;
      readonly failed: boolean;
    })
  | (AgentEventBase & {
      readonly type: "workspace.patch";
      readonly changedFiles: readonly ChangedFile[];
      readonly sha256: string;
    })
  | (AgentEventBase & {
      readonly type: "diagnostic";
      readonly level: "debug" | "info" | "warning" | "error";
      readonly message: string;
    })
  | (AgentEventBase & {
      readonly type: "run.completed";
      readonly status: AgentExecutionResult["status"];
      readonly summary: string;
    });

export type AgentEventInput = AgentEvent extends infer Event
  ? Event extends AgentEventBase
    ? Omit<Event, keyof AgentEventBase>
    : never
  : never;

export type AgentEventHandler = (event: AgentEvent) => Promise<void> | void;

export interface SandboxSecurityAttestation {
  readonly boundary: "hardened_container" | "microvm";
  readonly ephemeral: true;
  readonly hostFilesystem: "none";
  readonly outboundNetwork: "provider_api_only";
  readonly sourceControlPublishing: "blocked";
  readonly secretInjection: "provider_process_only";
  readonly outputRedaction: "enabled";
}

export interface SandboxCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: "workspace";
  readonly stdin?: string;
  /**
   * Values are secret references, never resolved values. The sandbox service must inject them only
   * into the provider process and strip them from every child process.
   */
  readonly secretEnvironment: Readonly<Record<string, SecretReference>>;
  readonly network: {
    readonly policy: "provider_api_only";
    readonly provider: Exclude<AgentProviderId, "cursor" | "scripted">;
  };
}

export type SandboxOutput =
  | { readonly type: "stdout"; readonly data: string }
  | { readonly type: "stderr"; readonly data: string };

export interface SandboxProcessResult {
  readonly exitCode: number;
  readonly durationMs: number;
  readonly signal?: string;
}

export interface IsolatedSandboxHandle {
  readonly kind: "isolated_job";
  readonly id: string;
  readonly security: SandboxSecurityAttestation;
  execute(
    command: SandboxCommand,
    options: {
      readonly signal?: AbortSignal;
      readonly onOutput: (output: SandboxOutput) => Promise<void> | void;
    },
  ): Promise<SandboxProcessResult>;
  capturePatch(baseRevision: string): Promise<PatchArtifact>;
}

export interface AgentExecutionContext {
  readonly sandbox?: IsolatedSandboxHandle;
  readonly signal?: AbortSignal;
  readonly onEvent?: AgentEventHandler;
}

export interface AgentProvider {
  readonly id: AgentProviderId;
  readonly capabilities: ProviderCapabilities;
  execute(task: AgentTask, context: AgentExecutionContext): Promise<AgentExecutionResult>;
}
