import type { JsonValue, TelemetryEnvelope } from "@closedloop/contracts";
import { relations, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  bigint,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType() {
    return "bytea";
  },
});

const emptyJsonObject = sql`'{}'::jsonb`;
const emptyTextArray = sql`'{}'::text[]`;

export const automationModeEnum = pgEnum("automation_mode", ["observe", "pull_request", "merge"]);
export const agentProviderEnum = pgEnum("agent_provider", [
  "codex",
  "claude",
  "cursor",
  "scripted",
]);
export const eventLevelEnum = pgEnum("event_level", ["debug", "info", "warning", "error", "fatal"]);
export const issueStatusEnum = pgEnum("issue_status", [
  "open",
  "processing",
  "resolved",
  "ignored",
]);
export const workflowStatusEnum = pgEnum("workflow_status", [
  "queued",
  "running",
  "awaiting_approval",
  "succeeded",
  "failed",
  "cancelled",
]);
export const workflowStepStatusEnum = pgEnum("workflow_step_status", [
  "pending",
  "running",
  "awaiting_approval",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
]);
export const workflowStepNameEnum = pgEnum("workflow_step_name", [
  "intake",
  "diagnose",
  "reproduce",
  "implement",
  "regression_test",
  "review",
  "security_review",
  "open_pull_request",
  "await_checks",
  "approve_merge",
  "merge",
  "verify_deployment",
  "resolve_issue",
]);
export const providerAuthTypeEnum = pgEnum("provider_auth_type", ["oauth", "api_key"]);
export const connectionStatusEnum = pgEnum("connection_status", [
  "pending",
  "active",
  "error",
  "revoked",
]);
export const repositoryProviderEnum = pgEnum("repository_provider", ["github"]);
export const auditActorTypeEnum = pgEnum("audit_actor_type", [
  "user",
  "system",
  "agent",
  "integration",
]);
export const deploymentStatusEnum = pgEnum("deployment_status", [
  "pending",
  "building",
  "ready",
  "failed",
  "cancelled",
]);
export const organizationRoleEnum = pgEnum("organization_role", ["owner", "admin", "member"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authSubject: text("auth_subject").notNull(),
    email: text("email"),
    name: text("name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("users_auth_subject_uidx").on(table.authSubject),
    check(
      "users_auth_subject_length_check",
      sql`char_length(${table.authSubject}) between 1 and 512`,
    ),
    check(
      "users_email_length_check",
      sql`${table.email} is null or char_length(${table.email}) between 3 and 512`,
    ),
    check(
      "users_name_length_check",
      sql`${table.name} is null or char_length(${table.name}) between 1 and 120`,
    ),
  ],
);

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("organizations_slug_uidx").on(table.slug),
    check("organizations_name_length_check", sql`char_length(${table.name}) between 1 and 120`),
    check("organizations_slug_format_check", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

export const organizationMemberships = pgTable(
  "organization_memberships",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: organizationRoleEnum("role").default("member").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("organization_memberships_organization_user_uidx").on(
      table.organizationId,
      table.userId,
    ),
    index("organization_memberships_user_id_idx").on(table.userId),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    environment: text("environment").default("production").notNull(),
    automationMode: automationModeEnum("automation_mode").default("observe").notNull(),
    agentProvider: agentProviderEnum("agent_provider").default("codex").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("projects_organization_slug_uidx").on(table.organizationId, table.slug),
    index("projects_organization_id_idx").on(table.organizationId),
    check("projects_name_length_check", sql`char_length(${table.name}) between 1 and 120`),
    check("projects_slug_format_check", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      "projects_environment_length_check",
      sql`char_length(${table.environment}) between 1 and 128`,
    ),
  ],
);

export const projectApiKeys = pgTable(
  "project_api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: bytea("key_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("project_api_keys_prefix_uidx").on(table.keyPrefix),
    uniqueIndex("project_api_keys_hash_uidx").on(table.keyHash),
    index("project_api_keys_project_id_idx").on(table.projectId),
    index("project_api_keys_project_active_idx")
      .on(table.projectId, table.createdAt)
      .where(sql`${table.revokedAt} is null`),
    check("project_api_keys_name_length_check", sql`char_length(${table.name}) between 1 and 120`),
    check("project_api_keys_hash_length_check", sql`octet_length(${table.keyHash}) = 32`),
  ],
);

export const issues = pgTable(
  "issues",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    title: text("title").notNull(),
    culprit: text("culprit"),
    level: eventLevelEnum("level").notNull(),
    status: issueStatusEnum("status").default("open").notNull(),
    occurrenceCount: bigint("occurrence_count", { mode: "number" }).default(1).notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    latestEventId: uuid("latest_event_id").references((): AnyPgColumn => events.id, {
      onDelete: "restrict",
    }),
    activeWorkflowRunId: uuid("active_workflow_run_id").references(
      (): AnyPgColumn => workflowRuns.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("issues_project_fingerprint_uidx").on(table.projectId, table.fingerprint),
    index("issues_project_status_last_seen_idx").on(
      table.projectId,
      table.status,
      table.lastSeenAt,
      table.id,
    ),
    index("issues_project_last_seen_idx").on(table.projectId, table.lastSeenAt, table.id),
    index("issues_latest_event_id_idx").on(table.latestEventId),
    index("issues_active_workflow_run_id_idx")
      .on(table.activeWorkflowRunId)
      .where(sql`${table.activeWorkflowRunId} is not null`),
    check("issues_fingerprint_check", sql`${table.fingerprint} ~ '^[0-9a-f]{64}$'`),
    check("issues_occurrence_count_check", sql`${table.occurrenceCount} > 0`),
    check("issues_title_length_check", sql`char_length(${table.title}) between 1 and 8192`),
  ],
);

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    schemaVersion: smallint("schema_version").notNull(),
    fingerprint: text("fingerprint").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    environment: text("environment").notNull(),
    release: text("release"),
    level: eventLevelEnum("level").notNull(),
    message: text("message"),
    transaction: text("transaction"),
    traceId: text("trace_id"),
    spanId: text("span_id"),
    platform: text("platform").notNull(),
    payload: jsonb("payload").$type<TelemetryEnvelope>().notNull(),
  },
  (table) => [
    index("events_project_occurred_idx").on(table.projectId, table.occurredAt, table.id),
    index("events_issue_occurred_idx").on(table.issueId, table.occurredAt, table.id),
    index("events_project_fingerprint_occurred_idx").on(
      table.projectId,
      table.fingerprint,
      table.occurredAt,
    ),
    index("events_project_trace_id_idx")
      .on(table.projectId, table.traceId)
      .where(sql`${table.traceId} is not null`),
    check("events_schema_version_check", sql`${table.schemaVersion} > 0`),
    check("events_fingerprint_check", sql`${table.fingerprint} ~ '^[0-9a-f]{64}$'`),
    check(
      "events_environment_length_check",
      sql`char_length(${table.environment}) between 1 and 128`,
    ),
  ],
);

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    definition: text("definition").notNull(),
    status: workflowStatusEnum("status").default("queued").notNull(),
    currentStep: workflowStepNameEnum("current_step"),
    automationMode: automationModeEnum("automation_mode").notNull(),
    provider: agentProviderEnum("provider").notNull(),
    input: jsonb("input").$type<JsonValue>(),
    output: jsonb("output").$type<JsonValue>(),
    branch: text("branch"),
    pullRequestNumber: integer("pull_request_number"),
    pullRequestUrl: text("pull_request_url"),
    deploymentUrl: text("deployment_url"),
    attempt: integer("attempt").default(0).notNull(),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("workflow_runs_project_created_idx").on(table.projectId, table.createdAt, table.id),
    index("workflow_runs_issue_id_idx").on(table.issueId),
    index("workflow_runs_queue_idx")
      .on(table.status, table.leaseExpiresAt, table.createdAt)
      .where(sql`${table.status} in ('queued', 'running')`),
    uniqueIndex("workflow_runs_one_active_per_issue_uidx")
      .on(table.issueId)
      .where(sql`${table.status} in ('queued', 'running', 'awaiting_approval')`),
    check(
      "workflow_runs_definition_length_check",
      sql`char_length(${table.definition}) between 1 and 128`,
    ),
    check("workflow_runs_attempt_check", sql`${table.attempt} >= 0`),
    check(
      "workflow_runs_pull_request_number_check",
      sql`${table.pullRequestNumber} is null or ${table.pullRequestNumber} > 0`,
    ),
    check(
      "workflow_runs_lease_pair_check",
      sql`(${table.leaseOwner} is null) = (${table.leaseExpiresAt} is null)`,
    ),
  ],
);

export const workflowSteps = pgTable(
  "workflow_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => workflowRuns.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    name: workflowStepNameEnum("name").notNull(),
    status: workflowStepStatusEnum("status").default("pending").notNull(),
    attempt: integer("attempt").default(0).notNull(),
    agentRole: text("agent_role"),
    input: jsonb("input").$type<JsonValue>(),
    output: jsonb("output").$type<JsonValue>(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("workflow_steps_run_sequence_uidx").on(table.runId, table.sequence),
    uniqueIndex("workflow_steps_run_name_uidx").on(table.runId, table.name),
    index("workflow_steps_run_status_sequence_idx").on(table.runId, table.status, table.sequence),
    check("workflow_steps_sequence_check", sql`${table.sequence} >= 0`),
    check("workflow_steps_attempt_check", sql`${table.attempt} >= 0`),
  ],
);

export const providerConnections = pgTable(
  "provider_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: agentProviderEnum("provider").notNull(),
    authType: providerAuthTypeEnum("auth_type").notNull(),
    status: connectionStatusEnum("status").default("pending").notNull(),
    displayName: text("display_name").notNull(),
    externalAccountId: text("external_account_id"),
    encryptedCredentials: bytea("encrypted_credentials").notNull(),
    encryptionKeyVersion: text("encryption_key_version").notNull(),
    credentialHint: text("credential_hint"),
    scopes: text("scopes").array().default(emptyTextArray).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("provider_connections_organization_id_idx").on(table.organizationId),
    index("provider_connections_organization_provider_status_idx").on(
      table.organizationId,
      table.provider,
      table.status,
    ),
    uniqueIndex("provider_connections_external_account_uidx")
      .on(table.organizationId, table.provider, table.externalAccountId)
      .where(sql`${table.externalAccountId} is not null`),
    check(
      "provider_connections_display_name_length_check",
      sql`char_length(${table.displayName}) between 1 and 120`,
    ),
    check(
      "provider_connections_encrypted_credentials_check",
      sql`octet_length(${table.encryptedCredentials}) > 0`,
    ),
  ],
);

export const repositoryConnections = pgTable(
  "repository_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    provider: repositoryProviderEnum("provider").default("github").notNull(),
    status: connectionStatusEnum("status").default("pending").notNull(),
    installationId: text("installation_id"),
    repositoryNodeId: text("repository_node_id"),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    defaultBranch: text("default_branch").notNull(),
    permissions: jsonb("permissions")
      .$type<Record<string, JsonValue>>()
      .default(emptyJsonObject)
      .notNull(),
    webhookConfiguredAt: timestamp("webhook_configured_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("repository_connections_project_uidx").on(table.projectId),
    index("repository_connections_installation_id_idx")
      .on(table.installationId)
      .where(sql`${table.installationId} is not null`),
    check(
      "repository_connections_owner_length_check",
      sql`char_length(${table.owner}) between 1 and 128`,
    ),
    check(
      "repository_connections_name_length_check",
      sql`char_length(${table.name}) between 1 and 128`,
    ),
    check(
      "repository_connections_default_branch_length_check",
      sql`char_length(${table.defaultBranch}) between 1 and 256`,
    ),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    workflowRunId: uuid("workflow_run_id").references(() => workflowRuns.id, {
      onDelete: "set null",
    }),
    actorType: auditActorTypeEnum("actor_type").notNull(),
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, JsonValue>>()
      .default(emptyJsonObject)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_events_project_created_idx").on(table.projectId, table.createdAt, table.id),
    index("audit_events_subject_idx").on(table.projectId, table.subjectType, table.subjectId),
    index("audit_events_workflow_run_id_idx")
      .on(table.workflowRunId)
      .where(sql`${table.workflowRunId} is not null`),
    check("audit_events_actor_id_check", sql`char_length(${table.actorId}) between 1 and 512`),
    check("audit_events_action_check", sql`char_length(${table.action}) between 1 and 256`),
    check(
      "audit_events_subject_type_check",
      sql`char_length(${table.subjectType}) between 1 and 128`,
    ),
    check("audit_events_subject_id_check", sql`char_length(${table.subjectId}) between 1 and 512`),
  ],
);

export const deployments = pgTable(
  "deployments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    workflowRunId: uuid("workflow_run_id").references(() => workflowRuns.id, {
      onDelete: "set null",
    }),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    environment: text("environment").notNull(),
    status: deploymentStatusEnum("status").default("pending").notNull(),
    commitSha: text("commit_sha"),
    branch: text("branch"),
    url: text("url"),
    metadata: jsonb("metadata")
      .$type<Record<string, JsonValue>>()
      .default(emptyJsonObject)
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("deployments_project_provider_external_uidx").on(
      table.projectId,
      table.provider,
      table.externalId,
    ),
    index("deployments_project_created_idx").on(table.projectId, table.createdAt, table.id),
    index("deployments_workflow_run_id_idx")
      .on(table.workflowRunId)
      .where(sql`${table.workflowRunId} is not null`),
    check("deployments_provider_check", sql`char_length(${table.provider}) between 1 and 64`),
    check("deployments_external_id_check", sql`char_length(${table.externalId}) between 1 and 512`),
    check(
      "deployments_environment_check",
      sql`char_length(${table.environment}) between 1 and 128`,
    ),
    check(
      "deployments_commit_sha_check",
      sql`${table.commitSha} is null or ${table.commitSha} ~ '^[0-9a-fA-F]{7,64}$'`,
    ),
  ],
);

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(organizationMemberships),
  projects: many(projects),
  providerConnections: many(providerConnections),
}));

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(organizationMemberships),
}));

export const organizationMembershipsRelations = relations(organizationMemberships, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationMemberships.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [organizationMemberships.userId],
    references: [users.id],
  }),
}));

export const projectsRelations = relations(projects, ({ many, one }) => ({
  organization: one(organizations, {
    fields: [projects.organizationId],
    references: [organizations.id],
  }),
  apiKeys: many(projectApiKeys),
  issues: many(issues),
  events: many(events),
  workflowRuns: many(workflowRuns),
  repositoryConnection: one(repositoryConnections),
  auditEvents: many(auditEvents),
  deployments: many(deployments),
}));

export const issuesRelations = relations(issues, ({ many, one }) => ({
  project: one(projects, { fields: [issues.projectId], references: [projects.id] }),
  latestEvent: one(events, { fields: [issues.latestEventId], references: [events.id] }),
  activeWorkflowRun: one(workflowRuns, {
    fields: [issues.activeWorkflowRunId],
    references: [workflowRuns.id],
  }),
  events: many(events),
  workflowRuns: many(workflowRuns),
}));

export const eventsRelations = relations(events, ({ one }) => ({
  project: one(projects, { fields: [events.projectId], references: [projects.id] }),
  issue: one(issues, { fields: [events.issueId], references: [issues.id] }),
}));

export const workflowRunsRelations = relations(workflowRuns, ({ many, one }) => ({
  project: one(projects, { fields: [workflowRuns.projectId], references: [projects.id] }),
  issue: one(issues, { fields: [workflowRuns.issueId], references: [issues.id] }),
  steps: many(workflowSteps),
  deployments: many(deployments),
  auditEvents: many(auditEvents),
}));

export const workflowStepsRelations = relations(workflowSteps, ({ one }) => ({
  run: one(workflowRuns, { fields: [workflowSteps.runId], references: [workflowRuns.id] }),
}));

export const providerConnectionsRelations = relations(providerConnections, ({ one }) => ({
  organization: one(organizations, {
    fields: [providerConnections.organizationId],
    references: [organizations.id],
  }),
}));

export const repositoryConnectionsRelations = relations(repositoryConnections, ({ one }) => ({
  project: one(projects, {
    fields: [repositoryConnections.projectId],
    references: [projects.id],
  }),
}));

export const auditEventsRelations = relations(auditEvents, ({ one }) => ({
  project: one(projects, { fields: [auditEvents.projectId], references: [projects.id] }),
  workflowRun: one(workflowRuns, {
    fields: [auditEvents.workflowRunId],
    references: [workflowRuns.id],
  }),
}));

export const deploymentsRelations = relations(deployments, ({ one }) => ({
  project: one(projects, { fields: [deployments.projectId], references: [projects.id] }),
  workflowRun: one(workflowRuns, {
    fields: [deployments.workflowRunId],
    references: [workflowRuns.id],
  }),
}));

export type OrganizationRow = typeof organizations.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type OrganizationMembershipRow = typeof organizationMemberships.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectApiKeyRow = typeof projectApiKeys.$inferSelect;
export type IssueRow = typeof issues.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type WorkflowRunRow = typeof workflowRuns.$inferSelect;
export type WorkflowStepRow = typeof workflowSteps.$inferSelect;
export type ProviderConnectionRow = typeof providerConnections.$inferSelect;
export type RepositoryConnectionRow = typeof repositoryConnections.$inferSelect;
export type AuditEventRow = typeof auditEvents.$inferSelect;
export type DeploymentRow = typeof deployments.$inferSelect;
