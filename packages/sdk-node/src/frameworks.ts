import type { TelemetryClient } from "./client.js";
import { getCurrentClient } from "./global.js";

export interface ExpressLikeRequest {
  method?: string;
  url?: string;
  originalUrl?: string;
  route?: { path?: string };
}

export interface ExpressLikeResponse {
  statusCode?: number;
}

export type ExpressErrorHandler = (
  error: unknown,
  request: ExpressLikeRequest,
  response: ExpressLikeResponse,
  next: (error?: unknown) => void,
) => void;

export function expressErrorHandler(client?: TelemetryClient): ExpressErrorHandler {
  return (error, request, response, next) => {
    captureFrameworkError(
      client,
      error,
      "express",
      compactRequest({
        method: request.method,
        route: request.route?.path,
        statusCode: errorStatus(error) ?? response.statusCode,
        url: request.originalUrl ?? request.url,
      }),
    );
    next(error);
  };
}

export interface FastifyLikeRequest {
  method?: string;
  url?: string;
  routeOptions?: { url?: string };
  routerPath?: string;
}

export interface FastifyLikeReply {
  statusCode?: number;
  send(payload?: unknown): unknown;
}

export type FastifyErrorHandler = (
  error: unknown,
  request: FastifyLikeRequest,
  reply: FastifyLikeReply,
) => unknown;

/**
 * Creates a `setErrorHandler`-compatible function. Supply an existing handler
 * to preserve application-specific response formatting; otherwise Fastify's
 * `reply.send(error)` behavior is used.
 */
export function fastifyErrorHandler(
  client?: TelemetryClient,
  delegate?: FastifyErrorHandler,
): FastifyErrorHandler {
  return (error, request, reply) => {
    captureFastifyError(client, error, request, reply);
    return delegate ? delegate(error, request, reply) : reply.send(error);
  };
}

export type FastifyErrorHook = (
  request: FastifyLikeRequest,
  reply: FastifyLikeReply,
  error: unknown,
  done: (error?: Error) => void,
) => void;

/** A non-intercepting Fastify `onError` hook for apps that keep their existing handler. */
export function fastifyErrorHook(client?: TelemetryClient): FastifyErrorHook {
  return (request, reply, error, done) => {
    captureFastifyError(client, error, request, reply);
    done();
  };
}

function captureFastifyError(
  client: TelemetryClient | undefined,
  error: unknown,
  request: FastifyLikeRequest,
  reply: FastifyLikeReply,
): void {
  captureFrameworkError(
    client,
    error,
    "fastify",
    compactRequest({
      method: request.method,
      route: request.routeOptions?.url ?? request.routerPath,
      statusCode: errorStatus(error) ?? reply.statusCode,
      url: request.url,
    }),
  );
}

function captureFrameworkError(
  client: TelemetryClient | undefined,
  error: unknown,
  mechanism: string,
  request: {
    method?: string;
    url?: string;
    route?: string;
    statusCode?: number;
  },
): void {
  (client ?? getCurrentClient())?.captureException(error, {
    mechanism,
    handled: true,
    request: compactRequest(request),
  });
}

function compactRequest(request: {
  method?: string | undefined;
  url?: string | undefined;
  route?: string | undefined;
  statusCode?: number | undefined;
}): {
  method?: string;
  url?: string;
  route?: string;
  statusCode?: number;
} {
  return Object.fromEntries(
    Object.entries(request).filter(
      (entry): entry is [string, string | number] => entry[1] !== undefined,
    ),
  ) as {
    method?: string;
    url?: string;
    route?: string;
    statusCode?: number;
  };
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { status?: unknown; statusCode?: unknown };
  const status = candidate.statusCode ?? candidate.status;
  return typeof status === "number" ? status : undefined;
}
