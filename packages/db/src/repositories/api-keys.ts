import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import {
  generateProjectApiKey,
  getProjectApiKeyPrefix,
  maskProjectApiKey,
  verifyProjectApiKey,
} from "../api-keys.js";
import type { Database } from "../client.js";
import { projectApiKeys, projects } from "../schema.js";
import { RepositoryNotFoundError } from "./errors.js";

export interface IssueProjectApiKeyInput {
  expiresAt?: Date | null;
  name: string;
  projectId: string;
}

export interface ProjectApiKeyMetadata {
  createdAt: Date;
  expiresAt: Date | null;
  id: string;
  keyHint: string;
  keyPrefix: string;
  lastUsedAt: Date | null;
  name: string;
  projectId: string;
  revokedAt: Date | null;
}

export interface AuthenticatedProjectApiKey {
  apiKeyId: string;
  project: typeof projects.$inferSelect;
}

function selectMetadata() {
  return {
    createdAt: projectApiKeys.createdAt,
    expiresAt: projectApiKeys.expiresAt,
    id: projectApiKeys.id,
    keyPrefix: projectApiKeys.keyPrefix,
    lastUsedAt: projectApiKeys.lastUsedAt,
    name: projectApiKeys.name,
    projectId: projectApiKeys.projectId,
    revokedAt: projectApiKeys.revokedAt,
  };
}

function toMetadata(row: Omit<ProjectApiKeyMetadata, "keyHint">): ProjectApiKeyMetadata {
  return { ...row, keyHint: maskProjectApiKey(row.keyPrefix) };
}

export class ProjectApiKeyRepository {
  constructor(private readonly db: Database) {}

  async issue(input: IssueProjectApiKeyInput) {
    const generated = generateProjectApiKey();
    const [row] = await this.db
      .insert(projectApiKeys)
      .values({
        expiresAt: input.expiresAt ?? null,
        keyHash: generated.hash,
        keyPrefix: generated.prefix,
        name: input.name,
        projectId: input.projectId,
      })
      .returning(selectMetadata());

    if (row === undefined) {
      throw new Error("Postgres did not return the created project API key");
    }

    return {
      apiKey: toMetadata(row),
      key: generated.key,
    };
  }

  async authenticate(candidate: string): Promise<AuthenticatedProjectApiKey | null> {
    const prefix = getProjectApiKeyPrefix(candidate);
    if (prefix === null) {
      return null;
    }

    const [record] = await this.db
      .select({
        apiKeyId: projectApiKeys.id,
        expiresAt: projectApiKeys.expiresAt,
        keyHash: projectApiKeys.keyHash,
        project: projects,
        revokedAt: projectApiKeys.revokedAt,
      })
      .from(projectApiKeys)
      .innerJoin(projects, eq(projects.id, projectApiKeys.projectId))
      .where(eq(projectApiKeys.keyPrefix, prefix))
      .limit(1);

    if (record === undefined || !verifyProjectApiKey(candidate, record.keyHash)) {
      return null;
    }

    const now = new Date();
    const [used] = await this.db
      .update(projectApiKeys)
      .set({ lastUsedAt: sql`now()` })
      .where(
        and(
          eq(projectApiKeys.id, record.apiKeyId),
          isNull(projectApiKeys.revokedAt),
          or(isNull(projectApiKeys.expiresAt), gt(projectApiKeys.expiresAt, now)),
        ),
      )
      .returning({ id: projectApiKeys.id });

    if (used === undefined) {
      return null;
    }

    return { apiKeyId: record.apiKeyId, project: record.project };
  }

  async listForProject(projectId: string): Promise<ProjectApiKeyMetadata[]> {
    const rows = await this.db
      .select(selectMetadata())
      .from(projectApiKeys)
      .where(eq(projectApiKeys.projectId, projectId))
      .orderBy(desc(projectApiKeys.createdAt), desc(projectApiKeys.id));
    return rows.map(toMetadata);
  }

  async revoke(apiKeyId: string, projectId: string): Promise<ProjectApiKeyMetadata> {
    const [row] = await this.db
      .update(projectApiKeys)
      .set({ revokedAt: sql`coalesce(${projectApiKeys.revokedAt}, now())` })
      .where(and(eq(projectApiKeys.id, apiKeyId), eq(projectApiKeys.projectId, projectId)))
      .returning(selectMetadata());

    if (row === undefined) {
      throw new RepositoryNotFoundError("Project API key");
    }
    return toMetadata(row);
  }
}
