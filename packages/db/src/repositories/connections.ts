import type { AgentProvider, JsonValue } from "@closedloop/contracts";
import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Database } from "../client.js";
import { providerConnections, repositoryConnections } from "../schema.js";
import { RepositoryNotFoundError } from "./errors.js";

type ConnectionStatus = "pending" | "active" | "error" | "revoked";

export interface StoreProviderConnectionInput {
  authType: "oauth" | "api_key";
  credentialHint?: string | null;
  displayName: string;
  encryptedCredentials: Uint8Array;
  encryptionKeyVersion: string;
  expiresAt?: Date | null;
  externalAccountId?: string | null;
  organizationId: string;
  provider: AgentProvider;
  scopes?: string[];
  status?: ConnectionStatus;
}

export interface UpsertRepositoryConnectionInput {
  defaultBranch: string;
  installationId?: string | null;
  name: string;
  owner: string;
  permissions?: Record<string, JsonValue>;
  projectId: string;
  repositoryNodeId?: string | null;
  status?: ConnectionStatus;
  webhookConfiguredAt?: Date | null;
}

const providerConnectionMetadataSelection = {
  authType: providerConnections.authType,
  createdAt: providerConnections.createdAt,
  credentialHint: providerConnections.credentialHint,
  displayName: providerConnections.displayName,
  error: providerConnections.error,
  expiresAt: providerConnections.expiresAt,
  externalAccountId: providerConnections.externalAccountId,
  id: providerConnections.id,
  lastValidatedAt: providerConnections.lastValidatedAt,
  organizationId: providerConnections.organizationId,
  provider: providerConnections.provider,
  scopes: providerConnections.scopes,
  status: providerConnections.status,
  updatedAt: providerConnections.updatedAt,
};

export class ConnectionRepository {
  constructor(private readonly db: Database) {}

  async storeProviderConnection(input: StoreProviderConnectionInput) {
    const [connection] = await this.db
      .insert(providerConnections)
      .values({
        authType: input.authType,
        credentialHint: input.credentialHint ?? null,
        displayName: input.displayName,
        encryptedCredentials: input.encryptedCredentials,
        encryptionKeyVersion: input.encryptionKeyVersion,
        expiresAt: input.expiresAt ?? null,
        externalAccountId: input.externalAccountId ?? null,
        organizationId: input.organizationId,
        provider: input.provider,
        scopes: input.scopes ?? [],
        status: input.status ?? "active",
      })
      .returning(providerConnectionMetadataSelection);
    if (connection === undefined) {
      throw new Error("Postgres did not return the stored provider connection");
    }
    return connection;
  }

  async listProviderConnections(organizationId: string) {
    return this.db
      .select(providerConnectionMetadataSelection)
      .from(providerConnections)
      .where(eq(providerConnections.organizationId, organizationId))
      .orderBy(asc(providerConnections.provider), asc(providerConnections.displayName));
  }

  /** Returns an encrypted envelope only to the trusted worker/control plane. */
  async getProviderCredentialEnvelopeForWorker(connectionId: string) {
    const now = new Date();
    const [connection] = await this.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, connectionId),
          eq(providerConnections.status, "active"),
          or(isNull(providerConnections.expiresAt), gt(providerConnections.expiresAt, now)),
        ),
      )
      .limit(1);
    return connection ?? null;
  }

  async revokeProviderConnection(connectionId: string) {
    const [connection] = await this.db
      .update(providerConnections)
      .set({ status: "revoked", updatedAt: sql`now()` })
      .where(eq(providerConnections.id, connectionId))
      .returning(providerConnectionMetadataSelection);
    if (connection === undefined) {
      throw new RepositoryNotFoundError("Provider connection");
    }
    return connection;
  }

  async upsertRepositoryConnection(input: UpsertRepositoryConnectionInput) {
    const values = {
      defaultBranch: input.defaultBranch,
      installationId: input.installationId ?? null,
      name: input.name,
      owner: input.owner,
      permissions: input.permissions ?? {},
      projectId: input.projectId,
      repositoryNodeId: input.repositoryNodeId ?? null,
      status: input.status ?? ("active" as const),
      webhookConfiguredAt: input.webhookConfiguredAt ?? null,
    };
    const [connection] = await this.db
      .insert(repositoryConnections)
      .values(values)
      .onConflictDoUpdate({
        set: { ...values, updatedAt: sql`now()` },
        target: repositoryConnections.projectId,
      })
      .returning();
    if (connection === undefined) {
      throw new Error("Postgres did not return the repository connection");
    }
    return connection;
  }

  async getRepositoryConnection(projectId: string) {
    const [connection] = await this.db
      .select()
      .from(repositoryConnections)
      .where(eq(repositoryConnections.projectId, projectId))
      .limit(1);
    return connection ?? null;
  }
}
