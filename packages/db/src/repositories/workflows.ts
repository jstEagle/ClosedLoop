import type {
  AgentProvider,
  AutomationMode,
  JsonValue,
  WorkflowStatus,
  WorkflowStepName,
} from "@closedloop/contracts";
import { and, asc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import type { Database } from "../client.js";
import { auditEvents, issues, workflowRuns, workflowSteps } from "../schema.js";
import {
  RepositoryConflictError,
  RepositoryNotFoundError,
  WorkflowLeaseLostError,
} from "./errors.js";

type WorkflowStepStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "succeeded"
  | "failed"
  | "skipped"
  | "cancelled";

type WorkerTerminalStatus = Extract<WorkflowStatus, "succeeded" | "failed" | "cancelled">;
type WorkerRunTransitionStatus = WorkerTerminalStatus | "awaiting_approval";

export interface WorkflowActor {
  id: string;
  type: "user" | "system" | "agent" | "integration";
}

export interface WorkflowStepDefinitionInput {
  agentRole?: string | null;
  input?: JsonValue | null;
  name: WorkflowStepName;
}

export interface CreateWorkflowRunInput {
  actor?: WorkflowActor;
  automationMode: AutomationMode;
  definition: string;
  input?: JsonValue | null;
  issueId: string;
  projectId: string;
  provider: AgentProvider;
  steps: readonly WorkflowStepDefinitionInput[];
}

export interface ClaimWorkflowRunInput {
  leaseSeconds: number;
  workerId: string;
}

export interface TransitionWorkflowStepInput {
  error?: string | null;
  expectedStatus: WorkflowStepStatus;
  output?: JsonValue | null;
  runId: string;
  status: WorkflowStepStatus;
  step: WorkflowStepName;
  workerId: string;
}

export interface TransitionWorkflowRunInput {
  currentStep?: WorkflowStepName | null;
  error?: string | null;
  output?: JsonValue | null;
  runId: string;
  status: WorkerRunTransitionStatus;
  workerId: string;
}

export interface UpdateWorkflowRunProgressInput {
  branch?: string | null;
  currentStep?: WorkflowStepName | null;
  deploymentUrl?: string | null;
  pullRequestNumber?: number | null;
  pullRequestUrl?: string | null;
  runId: string;
  workerId: string;
}

export interface RetryWorkflowRunInput {
  actor: WorkflowActor;
  runId: string;
}

export interface WorkflowRunWithSteps {
  run: typeof workflowRuns.$inferSelect;
  steps: (typeof workflowSteps.$inferSelect)[];
}

function validateLeaseSeconds(leaseSeconds: number): void {
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3_600) {
    throw new RangeError("Workflow lease must be between 1 and 3600 seconds");
  }
}

function assertUniqueSteps(steps: readonly WorkflowStepDefinitionInput[]): void {
  if (steps.length === 0) {
    throw new RangeError("A workflow run must contain at least one step");
  }

  const names = new Set(steps.map((step) => step.name));
  if (names.size !== steps.length) {
    throw new RepositoryConflictError("A workflow cannot contain duplicate step names");
  }
}

export class WorkflowRepository {
  constructor(private readonly db: Database) {}

  async createRun(input: CreateWorkflowRunInput): Promise<WorkflowRunWithSteps> {
    assertUniqueSteps(input.steps);

    return this.db.transaction(async (tx) => {
      const [issue] = await tx
        .select({ activeWorkflowRunId: issues.activeWorkflowRunId, id: issues.id })
        .from(issues)
        .where(and(eq(issues.id, input.issueId), eq(issues.projectId, input.projectId)))
        .limit(1)
        .for("update");

      if (issue === undefined) {
        throw new RepositoryNotFoundError("Issue");
      }
      if (issue.activeWorkflowRunId !== null) {
        throw new RepositoryConflictError("The issue already has an active workflow run");
      }

      const [run] = await tx
        .insert(workflowRuns)
        .values({
          automationMode: input.automationMode,
          definition: input.definition,
          input: input.input ?? null,
          issueId: input.issueId,
          projectId: input.projectId,
          provider: input.provider,
        })
        .returning();
      if (run === undefined) {
        throw new Error("Postgres did not return the created workflow run");
      }

      const steps = await tx
        .insert(workflowSteps)
        .values(
          input.steps.map((step, sequence) => ({
            agentRole: step.agentRole ?? null,
            input: step.input ?? null,
            name: step.name,
            runId: run.id,
            sequence,
          })),
        )
        .returning();

      await tx
        .update(issues)
        .set({ activeWorkflowRunId: run.id, status: "processing", updatedAt: sql`now()` })
        .where(eq(issues.id, input.issueId));

      const actor = input.actor ?? { id: "workflow", type: "system" as const };
      await tx.insert(auditEvents).values({
        action: "workflow.run.queued",
        actorId: actor.id,
        actorType: actor.type,
        metadata: { definition: input.definition, provider: input.provider },
        projectId: input.projectId,
        subjectId: run.id,
        subjectType: "workflow_run",
        workflowRunId: run.id,
      });

      return { run, steps };
    });
  }

  async getRun(runId: string): Promise<WorkflowRunWithSteps | null> {
    const [run] = await this.db
      .select()
      .from(workflowRuns)
      .where(eq(workflowRuns.id, runId))
      .limit(1);
    if (run === undefined) {
      return null;
    }

    const steps = await this.db
      .select()
      .from(workflowSteps)
      .where(eq(workflowSteps.runId, runId))
      .orderBy(asc(workflowSteps.sequence));
    return { run, steps };
  }

  async claimNext(input: ClaimWorkflowRunInput): Promise<WorkflowRunWithSteps | null> {
    validateLeaseSeconds(input.leaseSeconds);

    return this.db.transaction(async (tx) => {
      const [candidate] = await tx
        .select({ id: workflowRuns.id })
        .from(workflowRuns)
        .where(
          or(
            eq(workflowRuns.status, "queued"),
            and(eq(workflowRuns.status, "running"), lt(workflowRuns.leaseExpiresAt, sql`now()`)),
          ),
        )
        .orderBy(asc(workflowRuns.createdAt), asc(workflowRuns.id))
        .limit(1)
        .for("update", { skipLocked: true });

      if (candidate === undefined) {
        return null;
      }

      const [run] = await tx
        .update(workflowRuns)
        .set({
          attempt: sql`${workflowRuns.attempt} + 1`,
          leaseExpiresAt: sql`now() + (${input.leaseSeconds} * interval '1 second')`,
          leaseOwner: input.workerId,
          startedAt: sql`coalesce(${workflowRuns.startedAt}, now())`,
          status: "running",
          updatedAt: sql`now()`,
        })
        .where(eq(workflowRuns.id, candidate.id))
        .returning();
      if (run === undefined) {
        throw new Error("The claimed workflow run disappeared");
      }

      const steps = await tx
        .select()
        .from(workflowSteps)
        .where(eq(workflowSteps.runId, run.id))
        .orderBy(asc(workflowSteps.sequence));
      return { run, steps };
    });
  }

  async renewLease(input: ClaimWorkflowRunInput & { runId: string }) {
    validateLeaseSeconds(input.leaseSeconds);

    const [run] = await this.db
      .update(workflowRuns)
      .set({
        leaseExpiresAt: sql`now() + (${input.leaseSeconds} * interval '1 second')`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(workflowRuns.id, input.runId),
          eq(workflowRuns.status, "running"),
          eq(workflowRuns.leaseOwner, input.workerId),
          gt(workflowRuns.leaseExpiresAt, sql`now()`),
        ),
      )
      .returning();

    if (run === undefined) {
      throw new WorkflowLeaseLostError();
    }
    return run;
  }

  async transitionStep(input: TransitionWorkflowStepInput) {
    const [step] = await this.db
      .update(workflowSteps)
      .set({
        ...(input.error === undefined ? {} : { error: input.error }),
        ...(input.output === undefined ? {} : { output: input.output }),
        attempt:
          input.status === "running"
            ? sql`${workflowSteps.attempt} + 1`
            : sql`${workflowSteps.attempt}`,
        completedAt:
          input.status === "succeeded" ||
          input.status === "failed" ||
          input.status === "skipped" ||
          input.status === "cancelled"
            ? sql`now()`
            : sql`${workflowSteps.completedAt}`,
        startedAt:
          input.status === "running"
            ? sql`coalesce(${workflowSteps.startedAt}, now())`
            : sql`${workflowSteps.startedAt}`,
        status: input.status,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(workflowSteps.runId, input.runId),
          eq(workflowSteps.name, input.step),
          eq(workflowSteps.status, input.expectedStatus),
          sql`exists (
            select 1 from ${workflowRuns}
            where ${workflowRuns.id} = ${input.runId}
              and ${workflowRuns.status} = 'running'
              and ${workflowRuns.leaseOwner} = ${input.workerId}
              and ${workflowRuns.leaseExpiresAt} > now()
          )`,
        ),
      )
      .returning();

    if (step === undefined) {
      throw new WorkflowLeaseLostError();
    }
    return step;
  }

  async updateRunProgress(input: UpdateWorkflowRunProgressInput) {
    const [run] = await this.db
      .update(workflowRuns)
      .set({
        ...(input.branch === undefined ? {} : { branch: input.branch }),
        ...(input.currentStep === undefined ? {} : { currentStep: input.currentStep }),
        ...(input.deploymentUrl === undefined ? {} : { deploymentUrl: input.deploymentUrl }),
        ...(input.pullRequestNumber === undefined
          ? {}
          : { pullRequestNumber: input.pullRequestNumber }),
        ...(input.pullRequestUrl === undefined ? {} : { pullRequestUrl: input.pullRequestUrl }),
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(workflowRuns.id, input.runId),
          eq(workflowRuns.status, "running"),
          eq(workflowRuns.leaseOwner, input.workerId),
          gt(workflowRuns.leaseExpiresAt, sql`now()`),
        ),
      )
      .returning();

    if (run === undefined) {
      throw new WorkflowLeaseLostError();
    }
    return run;
  }

  async transitionRun(input: TransitionWorkflowRunInput) {
    return this.db.transaction(async (tx) => {
      const terminal = input.status !== "awaiting_approval";
      const [run] = await tx
        .update(workflowRuns)
        .set({
          ...(input.currentStep === undefined ? {} : { currentStep: input.currentStep }),
          ...(input.error === undefined ? {} : { error: input.error }),
          ...(input.output === undefined ? {} : { output: input.output }),
          completedAt: terminal ? sql`now()` : null,
          leaseExpiresAt: null,
          leaseOwner: null,
          status: input.status,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(workflowRuns.id, input.runId),
            eq(workflowRuns.status, "running"),
            eq(workflowRuns.leaseOwner, input.workerId),
            gt(workflowRuns.leaseExpiresAt, sql`now()`),
          ),
        )
        .returning();

      if (run === undefined) {
        throw new WorkflowLeaseLostError();
      }

      if (input.status === "succeeded") {
        await tx
          .update(issues)
          .set({
            activeWorkflowRunId: null,
            status: run.automationMode === "merge" ? "resolved" : "open",
            updatedAt: sql`now()`,
          })
          .where(and(eq(issues.id, run.issueId), eq(issues.activeWorkflowRunId, input.runId)));
      } else if (input.status === "failed" || input.status === "cancelled") {
        await tx
          .update(issues)
          .set({ activeWorkflowRunId: null, status: "open", updatedAt: sql`now()` })
          .where(and(eq(issues.id, run.issueId), eq(issues.activeWorkflowRunId, input.runId)));
      }

      await tx.insert(auditEvents).values({
        action: `workflow.run.${input.status}`,
        actorId: input.workerId,
        actorType: "agent",
        metadata:
          input.error === undefined
            ? { status: input.status }
            : { error: input.error, status: input.status },
        projectId: run.projectId,
        subjectId: run.id,
        subjectType: "workflow_run",
        workflowRunId: run.id,
      });

      return run;
    });
  }

  async completeRun(
    input: Omit<TransitionWorkflowRunInput, "status"> & { status?: WorkerTerminalStatus },
  ) {
    return this.transitionRun({ ...input, status: input.status ?? "succeeded" });
  }

  async retryRun(input: RetryWorkflowRunInput) {
    return this.db.transaction(async (tx) => {
      const [run] = await tx
        .update(workflowRuns)
        .set({
          completedAt: null,
          error: null,
          leaseExpiresAt: null,
          leaseOwner: null,
          status: "queued",
          updatedAt: sql`now()`,
        })
        .where(and(eq(workflowRuns.id, input.runId), eq(workflowRuns.status, "failed")))
        .returning();

      if (run === undefined) {
        throw new RepositoryConflictError("Only a failed workflow run can be retried");
      }

      await tx
        .update(issues)
        .set({ activeWorkflowRunId: run.id, status: "processing", updatedAt: sql`now()` })
        .where(eq(issues.id, run.issueId));
      await tx.insert(auditEvents).values({
        action: "workflow.run.retried",
        actorId: input.actor.id,
        actorType: input.actor.type,
        metadata: {},
        projectId: run.projectId,
        subjectId: run.id,
        subjectType: "workflow_run",
        workflowRunId: run.id,
      });

      return run;
    });
  }

  async resumeApprovedRun(runId: string, approvedBy: WorkflowActor) {
    return this.db.transaction(async (tx) => {
      const [approvedStep] = await tx
        .update(workflowSteps)
        .set({
          completedAt: sql`now()`,
          output: { approvedBy: { id: approvedBy.id, type: approvedBy.type } },
          status: "succeeded",
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(workflowSteps.runId, runId),
            eq(workflowSteps.name, "approve_merge"),
            eq(workflowSteps.status, "awaiting_approval"),
          ),
        )
        .returning({ id: workflowSteps.id });
      if (approvedStep === undefined) {
        throw new RepositoryConflictError("The merge approval step is not awaiting approval");
      }

      const [run] = await tx
        .update(workflowRuns)
        .set({ status: "queued", updatedAt: sql`now()` })
        .where(and(eq(workflowRuns.id, runId), eq(workflowRuns.status, "awaiting_approval")))
        .returning();
      if (run === undefined) {
        throw new RepositoryConflictError("The workflow run is not awaiting approval");
      }

      await tx.insert(auditEvents).values({
        action: "workflow.run.approved",
        actorId: approvedBy.id,
        actorType: approvedBy.type,
        metadata: {},
        projectId: run.projectId,
        subjectId: run.id,
        subjectType: "workflow_run",
        workflowRunId: run.id,
      });
      return run;
    });
  }

  async cancelRun(runId: string, actor: WorkflowActor) {
    return this.db.transaction(async (tx) => {
      const [run] = await tx
        .update(workflowRuns)
        .set({
          completedAt: sql`now()`,
          leaseExpiresAt: null,
          leaseOwner: null,
          status: "cancelled",
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(workflowRuns.id, runId),
            inArray(workflowRuns.status, ["queued", "running", "awaiting_approval"]),
          ),
        )
        .returning();
      if (run === undefined) {
        throw new RepositoryConflictError("Only an active workflow run can be cancelled");
      }

      await tx
        .update(issues)
        .set({ activeWorkflowRunId: null, status: "open", updatedAt: sql`now()` })
        .where(and(eq(issues.id, run.issueId), eq(issues.activeWorkflowRunId, run.id)));
      await tx.insert(auditEvents).values({
        action: "workflow.run.cancelled",
        actorId: actor.id,
        actorType: actor.type,
        metadata: {},
        projectId: run.projectId,
        subjectId: run.id,
        subjectType: "workflow_run",
        workflowRunId: run.id,
      });
      return run;
    });
  }
}
