import { describe, expect, it } from "vitest";
import { createRepairWorkflow } from "./definition.js";
import { initialWorkflowState, transitionWorkflow } from "./reducer.js";

describe("repair workflow", () => {
  it("stops observe mode after evidence gathering", () => {
    const definition = createRepairWorkflow("observe");
    let state = initialWorkflowState(definition);

    let result = transitionWorkflow(definition, state, { type: "run_started" }, 2);
    state = result.state;
    expect(result.commands).toEqual([{ type: "enqueue_step", step: "intake" }]);

    for (const step of ["intake", "diagnose", "reproduce"] as const) {
      state = transitionWorkflow(definition, state, { type: "step_started", step }, 2).state;
      result = transitionWorkflow(definition, state, { type: "step_succeeded", step }, 2);
      state = result.state;
    }

    expect(state.status).toBe("succeeded");
    expect(state.currentStep).toBeNull();
  });

  it("requires approval before merge mode can continue", () => {
    const definition = createRepairWorkflow("merge");
    let state = initialWorkflowState(definition);
    state = transitionWorkflow(definition, state, { type: "run_started" }, 2).state;

    const beforeGate = definition.steps.slice(
      0,
      definition.steps.findIndex((step) => step.name === "approve_merge"),
    );
    for (const step of beforeGate) {
      state = transitionWorkflow(
        definition,
        state,
        { type: "step_started", step: step.name },
        2,
      ).state;
      state = transitionWorkflow(
        definition,
        state,
        { type: "step_succeeded", step: step.name },
        2,
      ).state;
    }

    expect(state.status).toBe("awaiting_approval");
    expect(state.currentStep).toBe("approve_merge");

    const approved = transitionWorkflow(
      definition,
      state,
      { type: "approval_granted", step: "approve_merge", actorId: "user_1" },
      2,
    );
    expect(approved.state.status).toBe("running");
    expect(approved.commands).toEqual([{ type: "enqueue_step", step: "merge" }]);
  });

  it("bounds retries", () => {
    const definition = createRepairWorkflow("observe");
    let state = initialWorkflowState(definition);
    state = transitionWorkflow(definition, state, { type: "run_started" }, 2).state;
    state = transitionWorkflow(
      definition,
      state,
      { type: "step_started", step: "intake" },
      2,
    ).state;
    state = transitionWorkflow(
      definition,
      state,
      { type: "step_failed", step: "intake", error: "temporary", retryable: true },
      2,
    ).state;
    expect(state.status).toBe("running");

    state = transitionWorkflow(
      definition,
      state,
      { type: "step_started", step: "intake" },
      2,
    ).state;
    const failed = transitionWorkflow(
      definition,
      state,
      { type: "step_failed", step: "intake", error: "still broken", retryable: true },
      2,
    );
    expect(failed.state.status).toBe("failed");
    expect(failed.commands).toEqual([{ type: "finish_run", status: "failed" }]);
  });
});
