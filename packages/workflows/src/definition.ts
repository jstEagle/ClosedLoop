import type { AutomationMode, WorkflowStepName } from "@closedloop/contracts";

export type StepExecutor = "system" | "agent" | "integration" | "approval";

export interface WorkflowStepDefinition {
  readonly name: WorkflowStepName;
  readonly executor: StepExecutor;
  readonly agentRole?:
    | "diagnostician"
    | "implementer"
    | "test_author"
    | "reviewer"
    | "security_reviewer";
  readonly description: string;
}

export interface RepairWorkflowDefinition {
  readonly id: "repair-v1";
  readonly version: 1;
  readonly mode: AutomationMode;
  readonly steps: readonly WorkflowStepDefinition[];
}

const baseSteps = {
  intake: {
    name: "intake",
    executor: "system",
    description: "Freeze the issue evidence, repository base SHA, and policy snapshot.",
  },
  diagnose: {
    name: "diagnose",
    executor: "agent",
    agentRole: "diagnostician",
    description: "Find the most likely root cause and cite repository and event evidence.",
  },
  reproduce: {
    name: "reproduce",
    executor: "agent",
    agentRole: "diagnostician",
    description: "Create or document a deterministic reproduction before changing code.",
  },
  implement: {
    name: "implement",
    executor: "agent",
    agentRole: "implementer",
    description: "Make the smallest safe change that addresses the reproduced failure.",
  },
  regressionTest: {
    name: "regression_test",
    executor: "agent",
    agentRole: "test_author",
    description: "Add focused regression coverage and run relevant project checks.",
  },
  review: {
    name: "review",
    executor: "agent",
    agentRole: "reviewer",
    description: "Independently review the patch for correctness and regressions.",
  },
  securityReview: {
    name: "security_review",
    executor: "agent",
    agentRole: "security_reviewer",
    description: "Check trust boundaries, credential handling, and security regressions.",
  },
  openPullRequest: {
    name: "open_pull_request",
    executor: "integration",
    description: "Publish the validated patch through a short-lived GitHub App token.",
  },
  awaitChecks: {
    name: "await_checks",
    executor: "integration",
    description: "Wait for required repository checks and external reviewers.",
  },
  approveMerge: {
    name: "approve_merge",
    executor: "approval",
    description: "Require authorized human approval before a production-impacting merge.",
  },
  merge: {
    name: "merge",
    executor: "integration",
    description: "Merge only the expected reviewed head SHA after all policy checks pass.",
  },
  verifyDeployment: {
    name: "verify_deployment",
    executor: "integration",
    description: "Verify the deployed artifact and confirm the issue signal has stopped.",
  },
  resolveIssue: {
    name: "resolve_issue",
    executor: "system",
    description: "Resolve the issue and retain the full audit trail.",
  },
} as const satisfies Record<string, WorkflowStepDefinition>;

export function createRepairWorkflow(mode: AutomationMode): RepairWorkflowDefinition {
  const observeSteps = [baseSteps.intake, baseSteps.diagnose, baseSteps.reproduce] as const;
  const pullRequestSteps = [
    ...observeSteps,
    baseSteps.implement,
    baseSteps.regressionTest,
    baseSteps.review,
    baseSteps.securityReview,
    baseSteps.openPullRequest,
    baseSteps.awaitChecks,
  ] as const;

  const steps =
    mode === "observe"
      ? observeSteps
      : mode === "pull_request"
        ? pullRequestSteps
        : [
            ...pullRequestSteps,
            baseSteps.approveMerge,
            baseSteps.merge,
            baseSteps.verifyDeployment,
            baseSteps.resolveIssue,
          ];

  return { id: "repair-v1", version: 1, mode, steps };
}
