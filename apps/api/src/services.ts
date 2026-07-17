import type {
  AgentProvider,
  AutomationMode,
  CreateProjectInput,
  IngestionResponse,
  Issue,
  Project,
  TelemetryEnvelope,
  WorkflowRun,
} from "@closedloop/contracts";

export interface ControlPrincipal {
  subject: string;
  userId: string;
  defaultOrganizationId: string;
  organizationIds: readonly string[];
}

export interface BootstrapIdentity {
  subject: string;
  email?: string;
  name?: string;
}

export interface ApiServices {
  ready(): Promise<void>;
  authenticateIngestKey(rawKey: string): Promise<{ projectId: string } | null>;
  ingestEvent(projectId: string, envelope: TelemetryEnvelope): Promise<IngestionResponse>;
  bootstrapIdentity(identity: BootstrapIdentity): Promise<ControlPrincipal>;
  listProjects(
    principal: ControlPrincipal,
    input: { cursor?: string; limit: number },
  ): Promise<{ items: Project[]; nextCursor: string | null }>;
  createProject(
    principal: ControlPrincipal,
    organizationId: string,
    input: CreateProjectInput,
  ): Promise<{ project: Project; ingestKey: string }>;
  listIssues(
    principal: ControlPrincipal,
    input: { projectId: string; status?: string; cursor?: string; limit: number },
  ): Promise<{ items: Issue[]; nextCursor: string | null }>;
  getIssue(
    principal: ControlPrincipal,
    issueId: string,
  ): Promise<{ issue: Issue; events: unknown[]; activeWorkflow: WorkflowRun | null } | null>;
  startRepair(
    principal: ControlPrincipal,
    issueId: string,
    input: { automationMode?: AutomationMode; provider?: AgentProvider; idempotencyKey: string },
  ): Promise<{ runId: string; deduplicated: boolean }>;
  getWorkflowRun(principal: ControlPrincipal, runId: string): Promise<WorkflowRun | null>;
  approveWorkflowRun(
    principal: ControlPrincipal,
    runId: string,
    actorId: string,
  ): Promise<WorkflowRun | null>;
  cancelWorkflowRun(
    principal: ControlPrincipal,
    runId: string,
    actorId: string,
    reason?: string,
  ): Promise<WorkflowRun | null>;
}
