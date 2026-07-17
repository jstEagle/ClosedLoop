CREATE TYPE "automation_mode" AS ENUM ('observe', 'pull_request', 'merge');
--> statement-breakpoint
CREATE TYPE "agent_provider" AS ENUM ('codex', 'claude', 'cursor', 'scripted');
--> statement-breakpoint
CREATE TYPE "event_level" AS ENUM ('debug', 'info', 'warning', 'error', 'fatal');
--> statement-breakpoint
CREATE TYPE "issue_status" AS ENUM ('open', 'processing', 'resolved', 'ignored');
--> statement-breakpoint
CREATE TYPE "workflow_status" AS ENUM ('queued', 'running', 'awaiting_approval', 'succeeded', 'failed', 'cancelled');
--> statement-breakpoint
CREATE TYPE "workflow_step_status" AS ENUM ('pending', 'running', 'awaiting_approval', 'succeeded', 'failed', 'skipped', 'cancelled');
--> statement-breakpoint
CREATE TYPE "workflow_step_name" AS ENUM ('intake', 'diagnose', 'reproduce', 'implement', 'regression_test', 'review', 'security_review', 'open_pull_request', 'await_checks', 'approve_merge', 'merge', 'verify_deployment', 'resolve_issue');
--> statement-breakpoint
CREATE TYPE "provider_auth_type" AS ENUM ('oauth', 'api_key');
--> statement-breakpoint
CREATE TYPE "connection_status" AS ENUM ('pending', 'active', 'error', 'revoked');
--> statement-breakpoint
CREATE TYPE "repository_provider" AS ENUM ('github');
--> statement-breakpoint
CREATE TYPE "audit_actor_type" AS ENUM ('user', 'system', 'agent', 'integration');
--> statement-breakpoint
CREATE TYPE "deployment_status" AS ENUM ('pending', 'building', 'ready', 'failed', 'cancelled');
--> statement-breakpoint
CREATE TYPE "organization_role" AS ENUM ('owner', 'admin', 'member');
--> statement-breakpoint

CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_subject" text NOT NULL,
	"email" text,
	"name" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "users_auth_subject_length_check" CHECK (char_length("users"."auth_subject") between 1 and 512),
	CONSTRAINT "users_email_length_check" CHECK ("users"."email" IS NULL OR char_length("users"."email") between 3 and 512),
	CONSTRAINT "users_name_length_check" CHECK ("users"."name" IS NULL OR char_length("users"."name") between 1 and 120)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "users_auth_subject_uidx" ON "users" ("auth_subject");
--> statement-breakpoint

CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_name_length_check" CHECK (char_length("organizations"."name") between 1 and 120),
	CONSTRAINT "organizations_slug_format_check" CHECK ("organizations"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_slug_uidx" ON "organizations" ("slug");
--> statement-breakpoint

CREATE TABLE "organization_memberships" (
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "organization_role" DEFAULT 'member' NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "organization_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "organization_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organization_memberships_organization_user_uidx" ON "organization_memberships" ("organization_id", "user_id");
--> statement-breakpoint
CREATE INDEX "organization_memberships_user_id_idx" ON "organization_memberships" ("user_id");
--> statement-breakpoint

CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"environment" text DEFAULT 'production' NOT NULL,
	"automation_mode" "automation_mode" DEFAULT 'observe' NOT NULL,
	"agent_provider" "agent_provider" DEFAULT 'codex' NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "projects_name_length_check" CHECK (char_length("projects"."name") between 1 and 120),
	CONSTRAINT "projects_slug_format_check" CHECK ("projects"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "projects_environment_length_check" CHECK (char_length("projects"."environment") between 1 and 128),
	CONSTRAINT "projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "projects_organization_slug_uidx" ON "projects" ("organization_id", "slug");
--> statement-breakpoint
CREATE INDEX "projects_organization_id_idx" ON "projects" ("organization_id");
--> statement-breakpoint

CREATE TABLE "project_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" bytea NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"last_used_at" timestamptz,
	"expires_at" timestamptz,
	"revoked_at" timestamptz,
	CONSTRAINT "project_api_keys_name_length_check" CHECK (char_length("project_api_keys"."name") between 1 and 120),
	CONSTRAINT "project_api_keys_hash_length_check" CHECK (octet_length("project_api_keys"."key_hash") = 32),
	CONSTRAINT "project_api_keys_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "project_api_keys_prefix_uidx" ON "project_api_keys" ("key_prefix");
--> statement-breakpoint
CREATE UNIQUE INDEX "project_api_keys_hash_uidx" ON "project_api_keys" ("key_hash");
--> statement-breakpoint
CREATE INDEX "project_api_keys_project_id_idx" ON "project_api_keys" ("project_id");
--> statement-breakpoint
CREATE INDEX "project_api_keys_project_active_idx" ON "project_api_keys" ("project_id", "created_at") WHERE "revoked_at" IS NULL;
--> statement-breakpoint

CREATE TABLE "issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"title" text NOT NULL,
	"culprit" text,
	"level" "event_level" NOT NULL,
	"status" "issue_status" DEFAULT 'open' NOT NULL,
	"occurrence_count" bigint DEFAULT 1 NOT NULL,
	"first_seen_at" timestamptz NOT NULL,
	"last_seen_at" timestamptz NOT NULL,
	"latest_event_id" uuid,
	"active_workflow_run_id" uuid,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "issues_fingerprint_check" CHECK ("issues"."fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "issues_occurrence_count_check" CHECK ("issues"."occurrence_count" > 0),
	CONSTRAINT "issues_title_length_check" CHECK (char_length("issues"."title") between 1 and 8192),
	CONSTRAINT "issues_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_project_fingerprint_uidx" ON "issues" ("project_id", "fingerprint");
--> statement-breakpoint
CREATE INDEX "issues_project_status_last_seen_idx" ON "issues" ("project_id", "status", "last_seen_at", "id");
--> statement-breakpoint
CREATE INDEX "issues_project_last_seen_idx" ON "issues" ("project_id", "last_seen_at", "id");
--> statement-breakpoint

CREATE TABLE "events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"schema_version" smallint NOT NULL,
	"fingerprint" text NOT NULL,
	"occurred_at" timestamptz NOT NULL,
	"received_at" timestamptz DEFAULT now() NOT NULL,
	"environment" text NOT NULL,
	"release" text,
	"level" "event_level" NOT NULL,
	"message" text,
	"transaction" text,
	"trace_id" text,
	"span_id" text,
	"platform" text NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "events_schema_version_check" CHECK ("events"."schema_version" > 0),
	CONSTRAINT "events_fingerprint_check" CHECK ("events"."fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "events_environment_length_check" CHECK (char_length("events"."environment") between 1 and 128),
	CONSTRAINT "events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE,
	CONSTRAINT "events_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX "events_project_occurred_idx" ON "events" ("project_id", "occurred_at", "id");
--> statement-breakpoint
CREATE INDEX "events_issue_occurred_idx" ON "events" ("issue_id", "occurred_at", "id");
--> statement-breakpoint
CREATE INDEX "events_project_fingerprint_occurred_idx" ON "events" ("project_id", "fingerprint", "occurred_at");
--> statement-breakpoint
CREATE INDEX "events_project_trace_id_idx" ON "events" ("project_id", "trace_id") WHERE "trace_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"definition" text NOT NULL,
	"status" "workflow_status" DEFAULT 'queued' NOT NULL,
	"current_step" "workflow_step_name",
	"automation_mode" "automation_mode" NOT NULL,
	"provider" "agent_provider" NOT NULL,
	"input" jsonb,
	"output" jsonb,
	"branch" text,
	"pull_request_number" integer,
	"pull_request_url" text,
	"deployment_url" text,
	"attempt" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamptz,
	"error" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"started_at" timestamptz,
	"completed_at" timestamptz,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_runs_definition_length_check" CHECK (char_length("workflow_runs"."definition") between 1 and 128),
	CONSTRAINT "workflow_runs_attempt_check" CHECK ("workflow_runs"."attempt" >= 0),
	CONSTRAINT "workflow_runs_pull_request_number_check" CHECK ("workflow_runs"."pull_request_number" IS NULL OR "workflow_runs"."pull_request_number" > 0),
	CONSTRAINT "workflow_runs_lease_pair_check" CHECK (("workflow_runs"."lease_owner" IS NULL) = ("workflow_runs"."lease_expires_at" IS NULL)),
	CONSTRAINT "workflow_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE,
	CONSTRAINT "workflow_runs_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX "workflow_runs_project_created_idx" ON "workflow_runs" ("project_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX "workflow_runs_issue_id_idx" ON "workflow_runs" ("issue_id");
--> statement-breakpoint
CREATE INDEX "workflow_runs_queue_idx" ON "workflow_runs" ("status", "lease_expires_at", "created_at") WHERE "status" IN ('queued', 'running');
--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_one_active_per_issue_uidx" ON "workflow_runs" ("issue_id") WHERE "status" IN ('queued', 'running', 'awaiting_approval');
--> statement-breakpoint

ALTER TABLE "issues" ADD CONSTRAINT "issues_latest_event_id_events_id_fk" FOREIGN KEY ("latest_event_id") REFERENCES "events"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_active_workflow_run_id_workflow_runs_id_fk" FOREIGN KEY ("active_workflow_run_id") REFERENCES "workflow_runs"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX "issues_latest_event_id_idx" ON "issues" ("latest_event_id");
--> statement-breakpoint
CREATE INDEX "issues_active_workflow_run_id_idx" ON "issues" ("active_workflow_run_id") WHERE "active_workflow_run_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "workflow_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"name" "workflow_step_name" NOT NULL,
	"status" "workflow_step_status" DEFAULT 'pending' NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"agent_role" text,
	"input" jsonb,
	"output" jsonb,
	"error" text,
	"started_at" timestamptz,
	"completed_at" timestamptz,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_steps_sequence_check" CHECK ("workflow_steps"."sequence" >= 0),
	CONSTRAINT "workflow_steps_attempt_check" CHECK ("workflow_steps"."attempt" >= 0),
	CONSTRAINT "workflow_steps_run_id_workflow_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "workflow_runs"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_steps_run_sequence_uidx" ON "workflow_steps" ("run_id", "sequence");
--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_steps_run_name_uidx" ON "workflow_steps" ("run_id", "name");
--> statement-breakpoint
CREATE INDEX "workflow_steps_run_status_sequence_idx" ON "workflow_steps" ("run_id", "status", "sequence");
--> statement-breakpoint

CREATE TABLE "provider_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" "agent_provider" NOT NULL,
	"auth_type" "provider_auth_type" NOT NULL,
	"status" "connection_status" DEFAULT 'pending' NOT NULL,
	"display_name" text NOT NULL,
	"external_account_id" text,
	"encrypted_credentials" bytea NOT NULL,
	"encryption_key_version" text NOT NULL,
	"credential_hint" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"expires_at" timestamptz,
	"last_validated_at" timestamptz,
	"error" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "provider_connections_display_name_length_check" CHECK (char_length("provider_connections"."display_name") between 1 and 120),
	CONSTRAINT "provider_connections_encrypted_credentials_check" CHECK (octet_length("provider_connections"."encrypted_credentials") > 0),
	CONSTRAINT "provider_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX "provider_connections_organization_id_idx" ON "provider_connections" ("organization_id");
--> statement-breakpoint
CREATE INDEX "provider_connections_organization_provider_status_idx" ON "provider_connections" ("organization_id", "provider", "status");
--> statement-breakpoint
CREATE UNIQUE INDEX "provider_connections_external_account_uidx" ON "provider_connections" ("organization_id", "provider", "external_account_id") WHERE "external_account_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "repository_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"provider" "repository_provider" DEFAULT 'github' NOT NULL,
	"status" "connection_status" DEFAULT 'pending' NOT NULL,
	"installation_id" text,
	"repository_node_id" text,
	"owner" text NOT NULL,
	"name" text NOT NULL,
	"default_branch" text NOT NULL,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"webhook_configured_at" timestamptz,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "repository_connections_owner_length_check" CHECK (char_length("repository_connections"."owner") between 1 and 128),
	CONSTRAINT "repository_connections_name_length_check" CHECK (char_length("repository_connections"."name") between 1 and 128),
	CONSTRAINT "repository_connections_default_branch_length_check" CHECK (char_length("repository_connections"."default_branch") between 1 and 256),
	CONSTRAINT "repository_connections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "repository_connections_project_uidx" ON "repository_connections" ("project_id");
--> statement-breakpoint
CREATE INDEX "repository_connections_installation_id_idx" ON "repository_connections" ("installation_id") WHERE "installation_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workflow_run_id" uuid,
	"actor_type" "audit_actor_type" NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "audit_events_actor_id_check" CHECK (char_length("audit_events"."actor_id") between 1 and 512),
	CONSTRAINT "audit_events_action_check" CHECK (char_length("audit_events"."action") between 1 and 256),
	CONSTRAINT "audit_events_subject_type_check" CHECK (char_length("audit_events"."subject_type") between 1 and 128),
	CONSTRAINT "audit_events_subject_id_check" CHECK (char_length("audit_events"."subject_id") between 1 and 512),
	CONSTRAINT "audit_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE,
	CONSTRAINT "audit_events_workflow_run_id_workflow_runs_id_fk" FOREIGN KEY ("workflow_run_id") REFERENCES "workflow_runs"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX "audit_events_project_created_idx" ON "audit_events" ("project_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX "audit_events_subject_idx" ON "audit_events" ("project_id", "subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX "audit_events_workflow_run_id_idx" ON "audit_events" ("workflow_run_id") WHERE "workflow_run_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "deployments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workflow_run_id" uuid,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"environment" text NOT NULL,
	"status" "deployment_status" DEFAULT 'pending' NOT NULL,
	"commit_sha" text,
	"branch" text,
	"url" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamptz,
	"finished_at" timestamptz,
	"verified_at" timestamptz,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "deployments_provider_check" CHECK (char_length("deployments"."provider") between 1 and 64),
	CONSTRAINT "deployments_external_id_check" CHECK (char_length("deployments"."external_id") between 1 and 512),
	CONSTRAINT "deployments_environment_check" CHECK (char_length("deployments"."environment") between 1 and 128),
	CONSTRAINT "deployments_commit_sha_check" CHECK ("deployments"."commit_sha" IS NULL OR "deployments"."commit_sha" ~ '^[0-9a-fA-F]{7,64}$'),
	CONSTRAINT "deployments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE,
	CONSTRAINT "deployments_workflow_run_id_workflow_runs_id_fk" FOREIGN KEY ("workflow_run_id") REFERENCES "workflow_runs"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "deployments_project_provider_external_uidx" ON "deployments" ("project_id", "provider", "external_id");
--> statement-breakpoint
CREATE INDEX "deployments_project_created_idx" ON "deployments" ("project_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX "deployments_workflow_run_id_idx" ON "deployments" ("workflow_run_id") WHERE "workflow_run_id" IS NOT NULL;
