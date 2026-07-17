import type { RepairWorkflowDefinition, WorkflowStepDefinition } from "./definition.js";
import type { StepStatus, WorkflowStatus, WorkflowStepName } from "./types.js";

export interface WorkflowStepState {
  readonly name: WorkflowStepName;
  readonly status: StepStatus;
  readonly attempt: number;
  readonly output?: unknown;
  readonly error?: string;
}

export interface WorkflowState {
  readonly status: WorkflowStatus;
  readonly version: number;
  readonly currentStep: WorkflowStepName | null;
  readonly steps: readonly WorkflowStepState[];
}

export type WorkflowEvent =
  | { type: "run_started" }
  | { type: "step_started"; step: WorkflowStepName }
  | { type: "step_succeeded"; step: WorkflowStepName; output?: unknown }
  | { type: "step_failed"; step: WorkflowStepName; error: string; retryable: boolean }
  | { type: "approval_granted"; step: WorkflowStepName; actorId: string }
  | { type: "approval_rejected"; step: WorkflowStepName; actorId: string; reason: string }
  | { type: "run_cancelled"; actorId: string; reason?: string };

export type WorkflowCommand =
  | { type: "enqueue_step"; step: WorkflowStepName }
  | { type: "request_approval"; step: WorkflowStepName }
  | { type: "retry_step"; step: WorkflowStepName; attempt: number }
  | { type: "finish_run"; status: "succeeded" | "failed" | "cancelled" };

export interface TransitionResult {
  readonly state: WorkflowState;
  readonly commands: readonly WorkflowCommand[];
}

export function initialWorkflowState(definition: RepairWorkflowDefinition): WorkflowState {
  return {
    status: "queued",
    version: 0,
    currentStep: null,
    steps: definition.steps.map((step) => ({ name: step.name, status: "pending", attempt: 0 })),
  };
}

function replaceStep(
  state: WorkflowState,
  name: WorkflowStepName,
  update: (step: WorkflowStepState) => WorkflowStepState,
): readonly WorkflowStepState[] {
  let found = false;
  const steps = state.steps.map((step) => {
    if (step.name !== name) return step;
    found = true;
    return update(step);
  });
  if (!found) throw new Error(`Unknown workflow step: ${name}`);
  return steps;
}

function definitionStep(
  definition: RepairWorkflowDefinition,
  name: WorkflowStepName,
): WorkflowStepDefinition {
  const step = definition.steps.find((candidate) => candidate.name === name);
  if (!step) throw new Error(`Step ${name} is not part of ${definition.id}`);
  return step;
}

function commandForNextStep(
  definition: RepairWorkflowDefinition,
  completed: WorkflowStepName,
): WorkflowCommand {
  const index = definition.steps.findIndex((step) => step.name === completed);
  const next = definition.steps[index + 1];
  if (!next) return { type: "finish_run", status: "succeeded" };
  return next.executor === "approval"
    ? { type: "request_approval", step: next.name }
    : { type: "enqueue_step", step: next.name };
}

export function transitionWorkflow(
  definition: RepairWorkflowDefinition,
  state: WorkflowState,
  event: WorkflowEvent,
  maxAttempts: number,
): TransitionResult {
  if (["succeeded", "failed", "cancelled"].includes(state.status)) {
    throw new Error(`Cannot transition terminal workflow in state ${state.status}`);
  }

  const nextVersion = state.version + 1;

  switch (event.type) {
    case "run_started": {
      if (state.status !== "queued") throw new Error("Workflow has already started");
      const first = definition.steps[0];
      if (!first) {
        return {
          state: { ...state, status: "succeeded", version: nextVersion },
          commands: [{ type: "finish_run", status: "succeeded" }],
        };
      }
      return {
        state: { ...state, status: "running", currentStep: first.name, version: nextVersion },
        commands: [{ type: "enqueue_step", step: first.name }],
      };
    }
    case "step_started": {
      definitionStep(definition, event.step);
      const current = state.steps.find((step) => step.name === event.step);
      if (current?.status !== "pending") {
        throw new Error(`Step ${event.step} cannot start from ${current?.status ?? "missing"}`);
      }
      return {
        state: {
          ...state,
          status: "running",
          currentStep: event.step,
          version: nextVersion,
          steps: replaceStep(state, event.step, (step) => ({
            ...step,
            status: "running",
            attempt: step.attempt + 1,
          })),
        },
        commands: [],
      };
    }
    case "step_succeeded": {
      const current = state.steps.find((step) => step.name === event.step);
      if (current?.status !== "running") {
        throw new Error(`Step ${event.step} cannot succeed from ${current?.status ?? "missing"}`);
      }
      const command = commandForNextStep(definition, event.step);
      const terminal = command.type === "finish_run";
      const approval = command.type === "request_approval";
      return {
        state: {
          ...state,
          status: terminal ? "succeeded" : approval ? "awaiting_approval" : "running",
          currentStep: terminal ? null : command.step,
          version: nextVersion,
          steps: replaceStep(state, event.step, (step) => ({
            ...step,
            status: "succeeded",
            ...(event.output === undefined ? {} : { output: event.output }),
          })),
        },
        commands: [command],
      };
    }
    case "step_failed": {
      const current = state.steps.find((step) => step.name === event.step);
      if (current?.status !== "running") {
        throw new Error(`Step ${event.step} cannot fail from ${current?.status ?? "missing"}`);
      }
      const retry = event.retryable && current.attempt < maxAttempts;
      return {
        state: {
          ...state,
          status: retry ? "running" : "failed",
          currentStep: retry ? event.step : null,
          version: nextVersion,
          steps: replaceStep(state, event.step, (step) => ({
            ...step,
            status: retry ? "pending" : "failed",
            error: event.error,
          })),
        },
        commands: retry
          ? [{ type: "retry_step", step: event.step, attempt: current.attempt + 1 }]
          : [{ type: "finish_run", status: "failed" }],
      };
    }
    case "approval_granted": {
      const step = definitionStep(definition, event.step);
      if (step.executor !== "approval" || state.status !== "awaiting_approval") {
        throw new Error(`Step ${event.step} is not awaiting approval`);
      }
      const command = commandForNextStep(definition, event.step);
      return {
        state: {
          ...state,
          status: command.type === "finish_run" ? "succeeded" : "running",
          currentStep: command.type === "finish_run" ? null : command.step,
          version: nextVersion,
          steps: replaceStep(state, event.step, (current) => ({
            ...current,
            status: "succeeded",
            attempt: Math.max(1, current.attempt),
            output: { approvedBy: event.actorId },
          })),
        },
        commands: [command],
      };
    }
    case "approval_rejected": {
      return {
        state: {
          ...state,
          status: "failed",
          currentStep: null,
          version: nextVersion,
          steps: replaceStep(state, event.step, (step) => ({
            ...step,
            status: "failed",
            error: event.reason,
          })),
        },
        commands: [{ type: "finish_run", status: "failed" }],
      };
    }
    case "run_cancelled":
      return {
        state: { ...state, status: "cancelled", currentStep: null, version: nextVersion },
        commands: [{ type: "finish_run", status: "cancelled" }],
      };
  }
}
