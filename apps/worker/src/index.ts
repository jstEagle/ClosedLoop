import { createDefaultAgentRuntime } from "@closedloop/agent-runtime";
import { loadConfig, runtimeEnvironmentFromArgs } from "@closedloop/config";
import type { JsonValue } from "@closedloop/contracts";
import { createDatabaseClient, createRepositories } from "@closedloop/db";
import { createRepairWorkflow } from "@closedloop/workflows";

const runtimeEnvironment = runtimeEnvironmentFromArgs(process.argv);
const config = loadConfig();
const connectionString = process.env.DATABASE_URL;

if (connectionString === undefined || connectionString.length === 0) {
  throw new Error("DATABASE_URL is required");
}

const database = createDatabaseClient(connectionString, {
  applicationName: "closedloop-worker",
  maxConnections: 5,
});
const repos = createRepositories(database.db);
const runtime = createDefaultAgentRuntime({
  scripted: {
    messages: ["ClosedLoop scripted worker completed the policy step."],
    summary: "Scripted worker completed the policy step.",
  },
});
const workerId = `worker-${process.pid}-${Date.now()}`;
let stopping = false;

console.log(
  JSON.stringify({
    environment: runtimeEnvironment,
    event: "worker.started",
    workerId,
  }),
);

while (!stopping) {
  const claimed = await repos.workflows.claimNext({
    leaseSeconds: config.workflow.leaseSeconds,
    workerId,
  });

  if (claimed === null) {
    await delay(config.verification.pollIntervalSeconds * 1_000);
    continue;
  }

  try {
    await processRun(claimed.run.id);
  } catch (error) {
    console.error(
      JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        event: "worker.run_failed",
        runId: claimed.run.id,
      }),
    );
  }
}

await database.close();

process.once("SIGINT", () => {
  stopping = true;
});
process.once("SIGTERM", () => {
  stopping = true;
});

async function processRun(runId: string): Promise<void> {
  const loaded = await repos.workflows.getRun(runId);
  if (loaded?.run.status !== "running") return;

  const definition = createRepairWorkflow(loaded.run.automationMode);
  for (const definitionStep of definition.steps) {
    const step = loaded.steps.find((candidate) => candidate.name === definitionStep.name);
    if (!step || step.status === "succeeded") continue;

    await repos.workflows.updateRunProgress({
      currentStep: step.name,
      runId,
      workerId,
    });

    if (definitionStep.executor === "approval") {
      await repos.workflows.transitionStep({
        expectedStatus: "pending",
        output: { requestedAt: new Date().toISOString() },
        runId,
        status: "awaiting_approval",
        step: step.name,
        workerId,
      });
      await repos.workflows.transitionRun({
        currentStep: step.name,
        runId,
        status: "awaiting_approval",
        workerId,
      });
      return;
    }

    await repos.workflows.transitionStep({
      expectedStatus: "pending",
      runId,
      status: "running",
      step: step.name,
      workerId,
    });

    const output = await executeStep(loaded.run.id, definitionStep);
    await repos.workflows.transitionStep({
      expectedStatus: "running",
      output,
      runId,
      status: "succeeded",
      step: step.name,
      workerId,
    });

    if (definitionStep.name === "open_pull_request") {
      await repos.workflows.updateRunProgress({
        branch: `closedloop/${loaded.run.issueId.slice(0, 8)}`,
        currentStep: step.name,
        pullRequestNumber: 1,
        pullRequestUrl: "https://github.com/jstEagle/ClosedLoop/pull/1",
        runId,
        workerId,
      });
    }

    if (definitionStep.name === "verify_deployment") {
      await repos.workflows.updateRunProgress({
        currentStep: step.name,
        deploymentUrl: null,
        runId,
        workerId,
      });
    }
  }

  await repos.workflows.transitionRun({
    currentStep: null,
    output: { completedBy: workerId },
    runId,
    status: "succeeded",
    workerId,
  });
}

async function executeStep(
  runId: string,
  step: ReturnType<typeof createRepairWorkflow>["steps"][number],
): Promise<JsonValue> {
  if (step.executor !== "agent") {
    return { completedAt: new Date().toISOString(), executor: step.executor };
  }

  const result = await runtime.execute({
    id: `${runId}:${step.name}`,
    prompt: step.description,
    provider: "scripted",
    repository: { baseRevision: "unconfigured" },
    role: step.agentRole ?? "diagnostician",
  });
  return {
    provider: result.provider,
    providerRunId: result.providerRunId ?? null,
    status: result.status,
    summary: result.summary,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
