export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "ClosedLoop API",
    version: "0.1.0",
    description: "Telemetry ingestion and the authenticated software-maintenance control plane.",
  },
  paths: {
    "/health/live": { get: { summary: "Process liveness" } },
    "/health/ready": { get: { summary: "Database readiness" } },
    "/v1/envelopes": { post: { summary: "Ingest a telemetry envelope" } },
    "/api/v1/projects": {
      get: { summary: "List projects" },
      post: { summary: "Create a project and ingest key" },
    },
    "/api/v1/issues": { get: { summary: "List grouped issues" } },
    "/api/v1/issues/{issueId}": { get: { summary: "Get issue detail" } },
    "/api/v1/issues/{issueId}/repairs": { post: { summary: "Start a repair workflow" } },
    "/api/v1/workflow-runs/{runId}": { get: { summary: "Get workflow run" } },
    "/api/v1/workflow-runs/{runId}/approve": { post: { summary: "Approve the merge gate" } },
    "/api/v1/workflow-runs/{runId}/cancel": { post: { summary: "Cancel a workflow" } },
  },
} as const;
