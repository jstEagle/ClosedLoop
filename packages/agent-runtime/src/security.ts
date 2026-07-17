import { AgentRuntimeError } from "./errors.js";
import type {
  AgentProviderId,
  AgentTask,
  IsolatedSandboxHandle,
  ProviderCredential,
} from "./types.js";

export function requireApiKeyCredential(
  task: AgentTask,
  provider: Exclude<AgentProviderId, "cursor" | "scripted">,
): ProviderCredential {
  if (task.credential?.kind !== "api_key") {
    throw new AgentRuntimeError(
      "CREDENTIAL_REQUIRED",
      `${provider} requires an API key secret reference; consumer OAuth is not accepted`,
    );
  }
  if (!task.credential.secret.id.trim()) {
    throw new AgentRuntimeError("CREDENTIAL_REQUIRED", "Credential secret reference is empty");
  }
  return task.credential;
}

export function requireSecureSandbox(
  sandbox: IsolatedSandboxHandle | undefined,
): IsolatedSandboxHandle {
  if (!sandbox) {
    throw new AgentRuntimeError(
      "SANDBOX_REQUIRED",
      "Untrusted repository code may run only in an isolated job sandbox",
    );
  }

  const security = sandbox.security;
  const validBoundary =
    security.boundary === "microvm" || security.boundary === "hardened_container";
  const valid =
    sandbox.kind === "isolated_job" &&
    validBoundary &&
    security.ephemeral === true &&
    security.hostFilesystem === "none" &&
    security.outboundNetwork === "provider_api_only" &&
    security.sourceControlPublishing === "blocked" &&
    security.secretInjection === "provider_process_only" &&
    security.outputRedaction === "enabled";

  if (!valid) {
    throw new AgentRuntimeError(
      "INVALID_SANDBOX",
      "Sandbox attestation does not enforce the ClosedLoop execution boundary",
    );
  }
  return sandbox;
}

export function assertTaskMatchesProvider(task: AgentTask, provider: AgentProviderId): void {
  if (task.provider !== provider) {
    throw new AgentRuntimeError(
      "PROVIDER_MISMATCH",
      `Task selected ${task.provider}, but the ${provider} provider received it`,
    );
  }
}
