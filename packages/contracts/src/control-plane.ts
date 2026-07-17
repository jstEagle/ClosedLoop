import { z } from "zod";
import { jsonValueSchema } from "./json.js";

export const automationModeSchema = z.enum(["observe", "pull_request", "merge"]);
export const agentProviderSchema = z.enum(["codex", "claude", "cursor", "scripted"]);
export const issueStatusSchema = z.enum(["open", "processing", "resolved", "ignored"]);
export const workflowStatusSchema = z.enum([
  "queued",
  "running",
  "awaiting_approval",
  "succeeded",
  "failed",
  "cancelled",
]);
export const stepStatusSchema = z.enum([
  "pending",
  "running",
  "awaiting_approval",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
]);

export const projectSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().min(1),
  name: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  environment: z.string().min(1).max(128),
  repository: z
    .object({
      owner: z.string().min(1).max(128),
      name: z.string().min(1).max(128),
      defaultBranch: z.string().min(1).max(256),
      installationId: z.string().max(128).nullable(),
    })
    .nullable(),
  automationMode: automationModeSchema,
  agentProvider: agentProviderSchema,
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});

export const createProjectInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  environment: z.string().trim().min(1).max(128).default("production"),
  automationMode: automationModeSchema.default("observe"),
  agentProvider: agentProviderSchema.default("codex"),
});

export const issueSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  fingerprint: z.string().length(64),
  title: z.string(),
  culprit: z.string().nullable(),
  level: z.enum(["debug", "info", "warning", "error", "fatal"]),
  status: issueStatusSchema,
  occurrenceCount: z.number().int().positive(),
  firstSeenAt: z.string().datetime({ offset: true }),
  lastSeenAt: z.string().datetime({ offset: true }),
  latestEventId: z.string().uuid(),
  activeWorkflowRunId: z.string().uuid().nullable(),
});

export const workflowStepNameSchema = z.enum([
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

export const workflowStepSchema = z.object({
  id: z.string().uuid(),
  runId: z.string().uuid(),
  sequence: z.number().int().nonnegative(),
  name: workflowStepNameSchema,
  status: stepStatusSchema,
  attempt: z.number().int().nonnegative(),
  agentRole: z.string().nullable(),
  startedAt: z.string().datetime({ offset: true }).nullable(),
  completedAt: z.string().datetime({ offset: true }).nullable(),
  output: jsonValueSchema.nullable(),
  error: z.string().nullable(),
});

export const workflowRunSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  issueId: z.string().uuid(),
  definition: z.string(),
  status: workflowStatusSchema,
  currentStep: workflowStepNameSchema.nullable(),
  automationMode: automationModeSchema,
  provider: agentProviderSchema,
  branch: z.string().nullable(),
  pullRequestNumber: z.number().int().positive().nullable(),
  pullRequestUrl: z.string().url().nullable(),
  deploymentUrl: z.string().url().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  startedAt: z.string().datetime({ offset: true }).nullable(),
  completedAt: z.string().datetime({ offset: true }).nullable(),
  steps: z.array(workflowStepSchema),
});

export const auditEventSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  actorType: z.enum(["user", "system", "agent", "integration"]),
  actorId: z.string(),
  action: z.string(),
  subjectType: z.string(),
  subjectId: z.string(),
  metadata: z.record(z.string(), jsonValueSchema),
  createdAt: z.string().datetime({ offset: true }),
});

export type AgentProvider = z.infer<typeof agentProviderSchema>;
export type AutomationMode = z.infer<typeof automationModeSchema>;
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type Issue = z.infer<typeof issueSchema>;
export type Project = z.infer<typeof projectSchema>;
export type StepStatus = z.infer<typeof stepStatusSchema>;
export type WorkflowRun = z.infer<typeof workflowRunSchema>;
export type WorkflowStatus = z.infer<typeof workflowStatusSchema>;
export type WorkflowStep = z.infer<typeof workflowStepSchema>;
export type WorkflowStepName = z.infer<typeof workflowStepNameSchema>;
