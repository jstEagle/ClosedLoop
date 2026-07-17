import { createHash } from "node:crypto";
import type { ClosedLoopConfig } from "@closedloop/config";
import type {
  AgentProvider,
  AutomationMode,
  CreateProjectInput,
  Issue,
  Project,
  TelemetryEnvelope,
  WorkflowRun,
  WorkflowStep,
} from "@closedloop/contracts";
import {
  createDatabaseClient,
  createRepositories,
  type DatabaseClient,
  type issues,
  type projects,
  type repositoryConnections,
  type WorkflowRunWithSteps,
  type workflowSteps,
} from "@closedloop/db";
import { computeEventFingerprint } from "@closedloop/telemetry-core";
import { createRepairWorkflow } from "@closedloop/workflows";
import { ApiHttpError, notFound } from "./errors.js";
import type { ApiServices, BootstrapIdentity, ControlPrincipal } from "./services.js";

type ProjectRow = typeof projects.$inferSelect;
type RepositoryRow = typeof repositoryConnections.$inferSelect;
type IssueRow = typeof issues.$inferSelect;
type WorkflowStepRow = typeof workflowSteps.$inferSelect;

export interface PostgresServicesOptions {
  config: ClosedLoopConfig;
  connectionString: string;
}

export class PostgresApiServices implements ApiServices {
  readonly #database: DatabaseClient;
  readonly #repos: ReturnType<typeof createRepositories>;

  constructor(options: PostgresServicesOptions) {
    this.#database = createDatabaseClient(options.connectionString, {
      applicationName: "closedloop-api",
      maxConnections: 10,
    });
    this.#repos = createRepositories(this.#database.db);
  }

  async ready(): Promise<void> {
    await this.#database.client`select 1`;
  }

  async close(): Promise<void> {
    await this.#database.close();
  }

  async authenticateIngestKey(rawKey: string): Promise<{ projectId: string } | null> {
    const authenticated = await this.#repos.projectApiKeys.authenticate(rawKey);
    return authenticated ? { projectId: authenticated.project.id } : null;
  }

  async ingestEvent(projectId: string, envelope: TelemetryEnvelope) {
    const fingerprint = computeEventFingerprint(envelope);
    return this.#repos.telemetry.ingest({
      culprit: culpritFromEnvelope(envelope),
      envelope,
      fingerprint,
      projectId,
      title: titleFromEnvelope(envelope),
    });
  }

  async bootstrapIdentity(identity: BootstrapIdentity): Promise<ControlPrincipal> {
    const user = await this.#repos.projects.upsertUser({
      authSubject: identity.subject,
      email: identity.email ?? null,
      name: identity.name ?? null,
    });
    let organizations = await this.#repos.projects.listOrganizationsForUser(user.id);

    if (organizations.length === 0) {
      const slug = personalOrganizationSlug(identity.subject);
      const organization =
        (await this.#repos.projects.getOrganizationBySlug(slug)) ??
        (await this.#repos.projects.createOrganization({
          name: identity.name ? `${identity.name}'s workspace` : "Personal workspace",
          slug,
        }));
      await this.#repos.projects.addOrganizationMember(organization.id, user.id, "owner");
      organizations = await this.#repos.projects.listOrganizationsForUser(user.id);
    }

    const organizationIds = organizations.map((row) => row.organization.id);
    const defaultOrganizationId = organizationIds[0];
    if (defaultOrganizationId === undefined) {
      throw new ApiHttpError(403, "organization_required", "No organization is available");
    }

    return {
      defaultOrganizationId,
      organizationIds,
      subject: identity.subject,
      userId: user.id,
    };
  }

  async listProjects(principal: ControlPrincipal) {
    const rows = await Promise.all(
      principal.organizationIds.map((organizationId) =>
        this.#repos.projects.listProjectsForOrganization(organizationId),
      ),
    );
    return {
      items: rows.flat().map((row) => mapProject(row.project, row.repository)),
      nextCursor: null,
    };
  }

  async createProject(
    principal: ControlPrincipal,
    organizationId: string,
    input: CreateProjectInput,
  ) {
    if (!principal.organizationIds.includes(organizationId)) {
      throw new ApiHttpError(403, "organization_forbidden", "The organization is not available");
    }
    const project = await this.#repos.projects.createProject({
      agentProvider: input.agentProvider,
      automationMode: input.automationMode,
      environment: input.environment,
      name: input.name,
      organizationId,
      slug: input.slug,
    });
    const key = await this.#repos.projectApiKeys.issue({
      name: "Default ingest key",
      projectId: project.id,
    });
    return { ingestKey: key.key, project: mapProject(project, null) };
  }

  async listIssues(
    principal: ControlPrincipal,
    input: { projectId: string; status?: string; cursor?: string; limit: number },
  ) {
    await this.#requireProjectAccess(principal, input.projectId);
    const page = await this.#repos.telemetry.listIssues({
      limit: input.limit,
      projectId: input.projectId,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      ...(input.status === undefined ? {} : { status: input.status as IssueRow["status"] }),
    });
    return { items: page.items.map(mapIssue), nextCursor: page.nextCursor };
  }

  async getIssue(principal: ControlPrincipal, issueId: string) {
    const issue = await this.#repos.telemetry.getIssueById(issueId);
    if (!issue) return null;
    await this.#requireProjectAccess(principal, issue.projectId);
    const events = await this.#repos.telemetry.listEvents({
      issueId: issue.id,
      limit: 25,
      projectId: issue.projectId,
    });
    const activeWorkflow = issue.activeWorkflowRunId
      ? await this.getWorkflowRun(principal, issue.activeWorkflowRunId)
      : null;
    return {
      activeWorkflow,
      events: events.items.map((event) => event.payload),
      issue: mapIssue(issue),
    };
  }

  async startRepair(
    principal: ControlPrincipal,
    issueId: string,
    input: { automationMode?: AutomationMode; provider?: AgentProvider; idempotencyKey: string },
  ) {
    const issue = await this.#repos.telemetry.getIssueById(issueId);
    if (!issue) throw notFound("Issue");
    const project = await this.#requireProjectAccess(principal, issue.projectId);

    if (issue.activeWorkflowRunId) {
      return { deduplicated: true, runId: issue.activeWorkflowRunId };
    }

    const automationMode = input.automationMode ?? project.automationMode;
    const provider = input.provider ?? project.agentProvider;
    const definition = createRepairWorkflow(automationMode);
    const run = await this.#repos.workflows.createRun({
      actor: { id: principal.userId, type: "user" },
      automationMode,
      definition: definition.id,
      input: {
        idempotencyKey: input.idempotencyKey,
        issueFingerprint: issue.fingerprint,
        issueTitle: issue.title,
      },
      issueId: issue.id,
      projectId: project.id,
      provider,
      steps: definition.steps.map((step) => ({
        agentRole: step.agentRole ?? null,
        input: { description: step.description, executor: step.executor },
        name: step.name,
      })),
    });
    return { deduplicated: false, runId: run.run.id };
  }

  async getWorkflowRun(principal: ControlPrincipal, runId: string): Promise<WorkflowRun | null> {
    const run = await this.#repos.workflows.getRun(runId);
    if (!run) return null;
    await this.#requireProjectAccess(principal, run.run.projectId);
    return mapWorkflowRun(run);
  }

  async approveWorkflowRun(
    principal: ControlPrincipal,
    runId: string,
    actorId: string,
  ): Promise<WorkflowRun | null> {
    const before = await this.#repos.workflows.getRun(runId);
    if (!before) return null;
    await this.#requireProjectAccess(principal, before.run.projectId);
    await this.#repos.workflows.resumeApprovedRun(runId, { id: actorId, type: "user" });
    return this.getWorkflowRun(principal, runId);
  }

  async cancelWorkflowRun(
    principal: ControlPrincipal,
    runId: string,
    actorId: string,
    reason?: string,
  ): Promise<WorkflowRun | null> {
    const before = await this.#repos.workflows.getRun(runId);
    if (!before) return null;
    await this.#requireProjectAccess(principal, before.run.projectId);
    await this.#repos.workflows.cancelRun(runId, { id: reason ?? actorId, type: "user" });
    return this.getWorkflowRun(principal, runId);
  }

  async #requireProjectAccess(principal: ControlPrincipal, projectId: string): Promise<ProjectRow> {
    const row = await this.#repos.projects.getProject(projectId);
    if (!row) throw notFound("Project");
    if (!principal.organizationIds.includes(row.project.organizationId)) {
      throw new ApiHttpError(403, "project_forbidden", "The project is not available");
    }
    return row.project;
  }
}

function mapProject(project: ProjectRow, repository: RepositoryRow | null): Project {
  return {
    agentProvider: project.agentProvider,
    automationMode: project.automationMode,
    createdAt: project.createdAt.toISOString(),
    environment: project.environment,
    id: project.id,
    name: project.name,
    organizationId: project.organizationId,
    repository: repository
      ? {
          defaultBranch: repository.defaultBranch,
          installationId: repository.installationId,
          name: repository.name,
          owner: repository.owner,
        }
      : null,
    slug: project.slug,
    updatedAt: project.updatedAt.toISOString(),
  };
}

function mapIssue(issue: IssueRow): Issue {
  if (issue.latestEventId === null) {
    throw new Error(`Issue ${issue.id} does not have a latest event`);
  }
  return {
    activeWorkflowRunId: issue.activeWorkflowRunId,
    culprit: issue.culprit,
    fingerprint: issue.fingerprint,
    firstSeenAt: issue.firstSeenAt.toISOString(),
    id: issue.id,
    lastSeenAt: issue.lastSeenAt.toISOString(),
    latestEventId: issue.latestEventId,
    level: issue.level,
    occurrenceCount: issue.occurrenceCount,
    projectId: issue.projectId,
    status: issue.status,
    title: issue.title,
  };
}

function mapWorkflowRun(input: WorkflowRunWithSteps): WorkflowRun {
  return {
    automationMode: input.run.automationMode,
    branch: input.run.branch,
    completedAt: input.run.completedAt?.toISOString() ?? null,
    createdAt: input.run.createdAt.toISOString(),
    currentStep: input.run.currentStep,
    definition: input.run.definition,
    deploymentUrl: input.run.deploymentUrl,
    id: input.run.id,
    issueId: input.run.issueId,
    projectId: input.run.projectId,
    provider: input.run.provider,
    pullRequestNumber: input.run.pullRequestNumber,
    pullRequestUrl: input.run.pullRequestUrl,
    startedAt: input.run.startedAt?.toISOString() ?? null,
    status: input.run.status,
    steps: input.steps.map(mapWorkflowStep),
  };
}

function mapWorkflowStep(step: WorkflowStepRow): WorkflowStep {
  return {
    agentRole: step.agentRole,
    attempt: step.attempt,
    completedAt: step.completedAt?.toISOString() ?? null,
    error: step.error,
    id: step.id,
    name: step.name,
    output: step.output ?? null,
    runId: step.runId,
    sequence: step.sequence,
    startedAt: step.startedAt?.toISOString() ?? null,
    status: step.status,
  };
}

function personalOrganizationSlug(subject: string): string {
  const digest = createHash("sha256").update(subject).digest("hex").slice(0, 12);
  return `personal-${digest}`;
}

function titleFromEnvelope(envelope: TelemetryEnvelope): string {
  if (envelope.exception) return `${envelope.exception.type}: ${envelope.exception.value}`;
  return envelope.message ?? "Telemetry event";
}

function culpritFromEnvelope(envelope: TelemetryEnvelope): string | null {
  const frame = envelope.exception?.frames.find((candidate) => candidate.inApp === true);
  if (!frame) return null;
  return [frame.function, frame.filename].filter(Boolean).join(" ");
}
