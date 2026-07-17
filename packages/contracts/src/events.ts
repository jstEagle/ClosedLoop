import { z } from "zod";
import { jsonValueSchema } from "./json.js";

export const eventLevelSchema = z.enum(["debug", "info", "warning", "error", "fatal"]);

export const stackFrameSchema = z.object({
  filename: z.string().max(2_048).optional(),
  function: z.string().max(512).optional(),
  module: z.string().max(512).optional(),
  line: z.number().int().nonnegative().optional(),
  column: z.number().int().nonnegative().optional(),
  inApp: z.boolean().optional(),
  contextLine: z.string().max(2_048).optional(),
});

export const exceptionSchema = z.object({
  type: z.string().min(1).max(512),
  value: z.string().min(1).max(8_192),
  stack: z.string().max(64_000).optional(),
  frames: z.array(stackFrameSchema).max(200).default([]),
  mechanism: z.string().max(256).optional(),
  handled: z.boolean().optional(),
});

export const breadcrumbSchema = z.object({
  timestamp: z.string().datetime({ offset: true }),
  category: z.string().max(128),
  level: eventLevelSchema.optional(),
  message: z.string().max(2_048).optional(),
  data: z.record(z.string(), jsonValueSchema).optional(),
});

export const telemetryEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(1),
    eventId: z.string().uuid(),
    occurredAt: z.string().datetime({ offset: true }),
    environment: z.string().min(1).max(128),
    release: z.string().max(256).optional(),
    level: eventLevelSchema,
    message: z.string().max(8_192).optional(),
    exception: exceptionSchema.optional(),
    logger: z.string().max(256).optional(),
    platform: z.string().max(128).default("node"),
    runtime: z.string().max(256).optional(),
    serverName: z.string().max(256).optional(),
    transaction: z.string().max(512).optional(),
    traceId: z.string().max(128).optional(),
    spanId: z.string().max(128).optional(),
    user: z
      .object({
        id: z.string().max(512).optional(),
        email: z.string().email().max(512).optional(),
        ipAddress: z.string().max(128).optional(),
      })
      .optional(),
    request: z
      .object({
        method: z.string().max(32).optional(),
        url: z.string().max(4_096).optional(),
        route: z.string().max(1_024).optional(),
        statusCode: z.number().int().min(100).max(599).optional(),
      })
      .optional(),
    tags: z.record(z.string().max(128), z.string().max(1_024)).optional(),
    contexts: z.record(z.string().max(128), jsonValueSchema).optional(),
    breadcrumbs: z.array(breadcrumbSchema).max(100).optional(),
    fingerprint: z.array(z.string().min(1).max(512)).max(20).optional(),
    sdk: z.object({
      name: z.string().min(1).max(128),
      version: z.string().min(1).max(64),
    }),
  })
  .refine((event) => event.message !== undefined || event.exception !== undefined, {
    message: "An event must include a message or exception",
  });

export type EventLevel = z.infer<typeof eventLevelSchema>;
export type StackFrame = z.infer<typeof stackFrameSchema>;
export type TelemetryEnvelope = z.infer<typeof telemetryEnvelopeSchema>;

export const ingestionResponseSchema = z.object({
  eventId: z.string().uuid(),
  issueId: z.string().uuid(),
  fingerprint: z.string().length(64),
  occurrenceCount: z.number().int().positive(),
  workflowRunId: z.string().uuid().nullable(),
});

export type IngestionResponse = z.infer<typeof ingestionResponseSchema>;
