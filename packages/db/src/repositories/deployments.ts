import type { JsonValue } from "@closedloop/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../client.js";
import { deployments } from "../schema.js";
import { RepositoryNotFoundError } from "./errors.js";

type DeploymentStatus = "pending" | "building" | "ready" | "failed" | "cancelled";

export interface UpsertDeploymentInput {
  branch?: string | null;
  commitSha?: string | null;
  environment: string;
  externalId: string;
  metadata?: Record<string, JsonValue>;
  projectId: string;
  provider: string;
  startedAt?: Date | null;
  status?: DeploymentStatus;
  url?: string | null;
  workflowRunId?: string | null;
}

export interface UpdateDeploymentStatusInput {
  deploymentId: string;
  finishedAt?: Date | null;
  metadata?: Record<string, JsonValue>;
  status: DeploymentStatus;
  url?: string | null;
  verifiedAt?: Date | null;
}

export class DeploymentRepository {
  constructor(private readonly db: Database) {}

  async upsert(input: UpsertDeploymentInput) {
    const values = {
      branch: input.branch ?? null,
      commitSha: input.commitSha ?? null,
      environment: input.environment,
      externalId: input.externalId,
      metadata: input.metadata ?? {},
      projectId: input.projectId,
      provider: input.provider,
      startedAt: input.startedAt ?? null,
      status: input.status ?? ("pending" as const),
      url: input.url ?? null,
      workflowRunId: input.workflowRunId ?? null,
    };
    const [deployment] = await this.db
      .insert(deployments)
      .values(values)
      .onConflictDoUpdate({
        set: { ...values, updatedAt: sql`now()` },
        target: [deployments.projectId, deployments.provider, deployments.externalId],
      })
      .returning();
    if (deployment === undefined) {
      throw new Error("Postgres did not return the deployment");
    }
    return deployment;
  }

  async updateStatus(input: UpdateDeploymentStatusInput) {
    const [deployment] = await this.db
      .update(deployments)
      .set({
        ...(input.finishedAt === undefined ? {} : { finishedAt: input.finishedAt }),
        ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
        ...(input.url === undefined ? {} : { url: input.url }),
        ...(input.verifiedAt === undefined ? {} : { verifiedAt: input.verifiedAt }),
        status: input.status,
        updatedAt: sql`now()`,
      })
      .where(eq(deployments.id, input.deploymentId))
      .returning();
    if (deployment === undefined) {
      throw new RepositoryNotFoundError("Deployment");
    }
    return deployment;
  }

  async listForProject(projectId: string, workflowRunId?: string) {
    return this.db
      .select()
      .from(deployments)
      .where(
        and(
          eq(deployments.projectId, projectId),
          workflowRunId === undefined ? undefined : eq(deployments.workflowRunId, workflowRunId),
        ),
      )
      .orderBy(desc(deployments.createdAt), desc(deployments.id));
  }
}
