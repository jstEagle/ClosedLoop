import {
  type AgentProvider,
  type AutomationMode,
  apiErrorSchema,
  type CreateProjectInput,
  createProjectInputSchema,
  type Issue,
  issueSchema,
  type Project,
  projectSchema,
  type WorkflowRun,
  workflowRunSchema,
} from "@closedloop/contracts";
import { z } from "zod";

export class ClosedLoopApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(input: {
    status: number;
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  }) {
    super(input.message);
    this.name = "ClosedLoopApiError";
    this.status = input.status;
    this.code = input.code;
    if (input.requestId !== undefined) this.requestId = input.requestId;
    if (input.details !== undefined) this.details = input.details;
  }
}

type HeaderProvider = () => HeadersInit | Promise<HeadersInit>;

export interface ClosedLoopClientOptions {
  baseUrl: string;
  headers?: HeaderProvider;
  fetch?: typeof globalThis.fetch;
}

const projectListSchema = z.object({
  items: z.array(projectSchema),
  nextCursor: z.string().nullable(),
});
const issueListSchema = z.object({
  items: z.array(issueSchema),
  nextCursor: z.string().nullable(),
});
const issueDetailSchema = z.object({
  issue: issueSchema,
  events: z.array(z.unknown()),
  activeWorkflow: workflowRunSchema.nullable(),
});
const createProjectResponseSchema = z.object({ project: projectSchema, ingestKey: z.string() });
const createRepairResponseSchema = z.object({
  runId: z.string().uuid(),
  deduplicated: z.boolean(),
});

export class ClosedLoopClient {
  readonly #baseUrl: string;
  readonly #headers?: HeaderProvider;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: ClosedLoopClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/$/, "");
    if (options.headers !== undefined) this.#headers = options.headers;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  async #request<T>(path: string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(this.#headers ? await this.#headers() : undefined);
    const requestHeaders = new Headers(init.headers);
    requestHeaders.forEach((value, key) => {
      headers.set(key, value);
    });
    headers.set("accept", "application/json");
    if (init.body !== undefined) headers.set("content-type", "application/json");

    const response = await this.#fetch(`${this.#baseUrl}${path}`, { ...init, headers });
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const parsed = apiErrorSchema.safeParse(payload);
      if (parsed.success) {
        throw new ClosedLoopApiError({
          code: parsed.data.error.code,
          ...(parsed.data.error.details === undefined
            ? {}
            : { details: parsed.data.error.details }),
          message: parsed.data.error.message,
          ...(parsed.data.error.requestId === undefined
            ? {}
            : { requestId: parsed.data.error.requestId }),
          status: response.status,
        });
      }
      throw new ClosedLoopApiError({
        status: response.status,
        code: "unexpected_response",
        message: `ClosedLoop API returned HTTP ${response.status}`,
      });
    }
    return schema.parse(payload);
  }

  listProjects(): Promise<{ items: Project[]; nextCursor: string | null }> {
    return this.#request("/api/v1/projects", projectListSchema);
  }

  createProject(input: CreateProjectInput): Promise<{ project: Project; ingestKey: string }> {
    const body = createProjectInputSchema.parse(input);
    return this.#request("/api/v1/projects", createProjectResponseSchema, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  listIssues(input: {
    projectId: string;
    status?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: Issue[]; nextCursor: string | null }> {
    const search = new URLSearchParams({ projectId: input.projectId });
    if (input.status) search.set("status", input.status);
    if (input.cursor) search.set("cursor", input.cursor);
    if (input.limit) search.set("limit", String(input.limit));
    return this.#request(`/api/v1/issues?${search}`, issueListSchema);
  }

  getIssue(issueId: string): Promise<{
    issue: Issue;
    events: unknown[];
    activeWorkflow: WorkflowRun | null;
  }> {
    return this.#request(`/api/v1/issues/${encodeURIComponent(issueId)}`, issueDetailSchema);
  }

  startRepair(
    issueId: string,
    input: { automationMode?: AutomationMode; provider?: AgentProvider } = {},
    idempotencyKey = crypto.randomUUID(),
  ): Promise<{ runId: string; deduplicated: boolean }> {
    return this.#request(
      `/api/v1/issues/${encodeURIComponent(issueId)}/repairs`,
      createRepairResponseSchema,
      {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey },
        body: JSON.stringify(input),
      },
    );
  }

  getWorkflowRun(runId: string): Promise<WorkflowRun> {
    return this.#request(`/api/v1/workflow-runs/${encodeURIComponent(runId)}`, workflowRunSchema);
  }

  approveWorkflowRun(runId: string): Promise<WorkflowRun> {
    return this.#request(
      `/api/v1/workflow-runs/${encodeURIComponent(runId)}/approve`,
      workflowRunSchema,
      { method: "POST", body: "{}" },
    );
  }

  cancelWorkflowRun(runId: string, reason?: string): Promise<WorkflowRun> {
    return this.#request(
      `/api/v1/workflow-runs/${encodeURIComponent(runId)}/cancel`,
      workflowRunSchema,
      { method: "POST", body: JSON.stringify({ reason }) },
    );
  }
}
