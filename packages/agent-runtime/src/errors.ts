export type AgentRuntimeErrorCode =
  | "CREDENTIAL_REQUIRED"
  | "INVALID_PROVIDER_OUTPUT"
  | "INVALID_SANDBOX"
  | "PROVIDER_MISMATCH"
  | "PROVIDER_NOT_FOUND"
  | "PROVIDER_POLICY_BLOCKED"
  | "SANDBOX_REQUIRED";

export class AgentRuntimeError extends Error {
  override readonly name = "AgentRuntimeError";

  constructor(
    readonly code: AgentRuntimeErrorCode,
    message: string,
  ) {
    super(message);
  }
}
