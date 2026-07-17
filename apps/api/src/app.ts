import type { ClosedLoopConfig } from "@closedloop/config";
import {
  agentProviderSchema,
  automationModeSchema,
  createProjectInputSchema,
  issueStatusSchema,
  telemetryEnvelopeSchema,
} from "@closedloop/contracts";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { ZodError, z } from "zod";
import { bearerToken, requireControlPrincipal, requireOrganization } from "./auth.js";
import { ApiHttpError, notFound } from "./errors.js";
import { openApiDocument } from "./openapi.js";
import type { ApiServices, ControlPrincipal } from "./services.js";

export interface CreateApiAppOptions {
  config: ClosedLoopConfig;
  services: ApiServices;
  runtimeEnvironment: string;
  internalApiToken?: string;
  logger?: boolean;
}

const idParameterSchema = z.object({ id: z.string().uuid() });
const projectListQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const issueListQuerySchema = z.object({
  projectId: z.string().uuid(),
  status: issueStatusSchema.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const startRepairBodySchema = z.object({
  automationMode: automationModeSchema.optional(),
  provider: agentProviderSchema.optional(),
});
const cancelBodySchema = z.object({ reason: z.string().trim().min(1).max(2_000).optional() });

function firstHeader(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export async function createApiApp(options: CreateApiAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: options.config.http.maxEnvelopeBytes,
    logger: options.logger ?? true,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: options.config.http.allowedOrigins,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "authorization",
      "content-type",
      "idempotency-key",
      "x-closedloop-auth-email",
      "x-closedloop-auth-name",
      "x-closedloop-auth-subject",
      "x-closedloop-internal-token",
      "x-closedloop-organization-id",
    ],
  });
  await app.register(rateLimit, { max: 600, timeWindow: "1 minute" });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: "invalid_request",
          message: "The request did not match the API contract",
          requestId: request.id,
          details: error.issues,
        },
      });
    }
    if (error instanceof ApiHttpError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          requestId: request.id,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      });
    }

    request.log.error({ error }, "Unhandled API error");
    return reply.status(500).send({
      error: {
        code: "internal_error",
        message: "An unexpected error occurred",
        requestId: request.id,
      },
    });
  });

  const controlPrincipal = (request: FastifyRequest): Promise<ControlPrincipal> =>
    requireControlPrincipal({
      request,
      services: options.services,
      development: options.runtimeEnvironment === "development",
      ...(options.internalApiToken === undefined
        ? {}
        : { internalApiToken: options.internalApiToken }),
    });

  app.get("/health/live", async () => ({ status: "ok" }));
  app.get("/health/ready", async (_request, reply) => {
    try {
      await options.services.ready();
      return { status: "ready" };
    } catch {
      return reply.status(503).send({ status: "not_ready" });
    }
  });
  app.get("/openapi.json", async () => openApiDocument);

  app.post(
    "/v1/envelopes",
    { config: { rateLimit: { max: 1_200, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const token = bearerToken(request);
      if (!token)
        throw new ApiHttpError(401, "invalid_ingest_key", "A project ingest key is required");
      const key = await options.services.authenticateIngestKey(token);
      if (!key)
        throw new ApiHttpError(401, "invalid_ingest_key", "The project ingest key is invalid");
      const envelope = telemetryEnvelopeSchema.parse(request.body);
      const result = await options.services.ingestEvent(key.projectId, envelope);
      return reply.status(202).send(result);
    },
  );

  app.get("/api/v1/projects", async (request) => {
    const principal = await controlPrincipal(request);
    const query = projectListQuerySchema.parse(request.query);
    return options.services.listProjects(principal, {
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      limit: query.limit,
    });
  });

  app.post("/api/v1/projects", async (request, reply) => {
    const principal = await controlPrincipal(request);
    const organizationId = requireOrganization(
      principal,
      firstHeader(request, "x-closedloop-organization-id"),
    );
    const input = createProjectInputSchema.parse(request.body);
    const result = await options.services.createProject(principal, organizationId, input);
    return reply.status(201).send(result);
  });

  app.get("/api/v1/issues", async (request) => {
    const principal = await controlPrincipal(request);
    const query = issueListQuerySchema.parse(request.query);
    return options.services.listIssues(principal, {
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      limit: query.limit,
      projectId: query.projectId,
      ...(query.status === undefined ? {} : { status: query.status }),
    });
  });

  app.get("/api/v1/issues/:id", async (request) => {
    const principal = await controlPrincipal(request);
    const { id } = idParameterSchema.parse(request.params);
    const issue = await options.services.getIssue(principal, id);
    if (!issue) throw notFound("Issue");
    return issue;
  });

  app.post("/api/v1/issues/:id/repairs", async (request, reply) => {
    const principal = await controlPrincipal(request);
    const { id } = idParameterSchema.parse(request.params);
    const body = startRepairBodySchema.parse(request.body ?? {});
    const idempotencyKey = firstHeader(request, "idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw new ApiHttpError(
        400,
        "idempotency_key_required",
        "A valid Idempotency-Key header is required",
      );
    }
    const result = await options.services.startRepair(principal, id, {
      idempotencyKey,
      ...(body.automationMode === undefined ? {} : { automationMode: body.automationMode }),
      ...(body.provider === undefined ? {} : { provider: body.provider }),
    });
    return reply.status(202).send(result);
  });

  app.get("/api/v1/workflow-runs/:id", async (request) => {
    const principal = await controlPrincipal(request);
    const { id } = idParameterSchema.parse(request.params);
    const run = await options.services.getWorkflowRun(principal, id);
    if (!run) throw notFound("Workflow run");
    return run;
  });

  app.post("/api/v1/workflow-runs/:id/approve", async (request) => {
    const principal = await controlPrincipal(request);
    const { id } = idParameterSchema.parse(request.params);
    const run = await options.services.approveWorkflowRun(principal, id, principal.userId);
    if (!run) throw notFound("Workflow run");
    return run;
  });

  app.post("/api/v1/workflow-runs/:id/cancel", async (request) => {
    const principal = await controlPrincipal(request);
    const { id } = idParameterSchema.parse(request.params);
    const body = cancelBodySchema.parse(request.body ?? {});
    const run = await options.services.cancelWorkflowRun(
      principal,
      id,
      principal.userId,
      body.reason,
    );
    if (!run) throw notFound("Workflow run");
    return run;
  });

  return app;
}
