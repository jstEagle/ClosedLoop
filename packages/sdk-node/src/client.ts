import { randomUUID } from "node:crypto";
import {
  type EventLevel,
  eventLevelSchema,
  type TelemetryEnvelope,
  telemetryEnvelopeSchema,
} from "@closedloop/contracts";
import { redactEnvelope } from "./redaction.js";
import { stringifyUnknown, toJsonRecord, truncate } from "./serialize.js";
import { parseStackFrames } from "./stack.js";
import { HttpTransport, isRetryableTransportError, retryAfterMs } from "./transport.js";
import type {
  BreadcrumbInput,
  CaptureContext,
  ClientOptions,
  DiscardReason,
  MessageCaptureContext,
  RedactionHook,
  Transport,
} from "./types.js";

const SDK_NAME = "closedloop.node";
const SDK_VERSION = "0.1.0";
type Breadcrumb = NonNullable<TelemetryEnvelope["breadcrumbs"]>[number];

interface ResolvedOptions {
  environment: string;
  release?: string;
  serverName?: string;
  platform: string;
  runtime: string;
  defaultTags: Readonly<Record<string, string>>;
  defaultContexts: Readonly<Record<string, unknown>>;
  maxBreadcrumbs: number;
  maxQueueSize: number;
  batchSize: number;
  flushIntervalMs: number;
  flushTimeoutMs: number;
  maxRetries: number;
  initialRetryDelayMs: number;
  maxRetryDelayMs: number;
  retryJitter: number;
  redaction: NonNullable<ClientOptions["redaction"]>;
  redactionHooks: readonly RedactionHook[];
  onDiscard?: ClientOptions["onDiscard"];
  onError?: ClientOptions["onError"];
}

export class TelemetryClient {
  private readonly options: ResolvedOptions;
  private readonly transport: Transport;
  private readonly breadcrumbs: Breadcrumb[] = [];
  private readonly queue: TelemetryEnvelope[] = [];
  private readonly integrationCleanups: Array<() => void> = [];
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private drainPromise: Promise<boolean> | undefined;
  private acceptingEvents = true;
  private closed = false;
  private discardedEvents = 0;

  constructor(options: ClientOptions) {
    this.options = resolveOptions(options);
    this.transport =
      options.transport ??
      new HttpTransport({
        apiKey: options.apiKey,
        endpoint: options.endpoint,
        ...(options.requestTimeoutMs === undefined
          ? {}
          : { requestTimeoutMs: options.requestTimeoutMs }),
      });
    this.installIntegrations(options);
  }

  get queueSize(): number {
    return this.queue.length;
  }

  get droppedEventCount(): number {
    return this.discardedEvents;
  }

  addBreadcrumb(input: BreadcrumbInput): void {
    if (!this.acceptingEvents || this.options.maxBreadcrumbs === 0) return;
    const breadcrumb = normalizeBreadcrumb(input);
    this.breadcrumbs.push(breadcrumb);
    while (this.breadcrumbs.length > this.options.maxBreadcrumbs) this.breadcrumbs.shift();
  }

  clearBreadcrumbs(): void {
    this.breadcrumbs.length = 0;
  }

  captureException(error: unknown, context: CaptureContext = {}): string {
    const eventId = randomUUID();
    if (!this.acceptingEvents) return eventId;

    try {
      const errorLike = asErrorLike(error);
      const stack = errorLike.stack ? truncate(errorLike.stack, 64_000) : undefined;
      const exception = {
        type: truncate(errorLike.name || "Error", 512) || "Error",
        value: truncate(errorLike.message || stringifyUnknown(error), 8_192) || "Unknown exception",
        ...(stack ? { stack } : {}),
        frames: parseStackFrames(stack),
        ...(context.mechanism ? { mechanism: truncate(context.mechanism, 256) } : {}),
        ...(context.handled !== undefined ? { handled: context.handled } : {}),
      };
      const event = this.buildEvent(eventId, { exception }, context, context.level ?? "error");
      this.enqueue(event);
    } catch (captureError) {
      this.reportError(captureError);
    }

    return eventId;
  }

  captureMessage(message: string, context?: MessageCaptureContext): string;
  captureMessage(message: string, level?: EventLevel, context?: MessageCaptureContext): string;
  captureMessage(
    message: string,
    levelOrContext: EventLevel | MessageCaptureContext = "info",
    explicitContext: MessageCaptureContext = {},
  ): string {
    const eventId = randomUUID();
    if (!this.acceptingEvents) return eventId;

    try {
      const context = typeof levelOrContext === "string" ? explicitContext : levelOrContext;
      const level =
        typeof levelOrContext === "string"
          ? eventLevelSchema.parse(levelOrContext)
          : (context.level ?? "info");
      const event = this.buildEvent(
        eventId,
        { message: truncate(String(message), 8_192) },
        context,
        level,
      );
      this.enqueue(event);
    } catch (captureError) {
      this.reportError(captureError);
    }

    return eventId;
  }

  async flush(timeoutMs = this.options.flushTimeoutMs): Promise<boolean> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;
    this.clearFlushTimer();
    if (this.queue.length === 0 && !this.drainPromise) return true;

    const drain = this.ensureDrain();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });

    const result = await Promise.race([drain, timedOut]);
    if (timer) clearTimeout(timer);
    if (this.acceptingEvents && this.queue.length > 0) this.scheduleFlush();
    return result;
  }

  async close(timeoutMs = this.options.flushTimeoutMs): Promise<boolean> {
    if (this.closed) return true;
    this.acceptingEvents = false;
    this.clearFlushTimer();
    this.removeIntegrations();

    const flushed = await this.flush(timeoutMs);
    this.closed = true;
    if (flushed || !this.drainPromise) {
      await this.closeTransport();
    } else {
      const activeDrain = this.drainPromise;
      void activeDrain.finally(() => this.closeTransport());
    }
    return flushed;
  }

  private buildEvent(
    eventId: string,
    content: { message: string } | { exception: TelemetryEnvelope["exception"] },
    context: CaptureContext,
    level: EventLevel,
  ): TelemetryEnvelope {
    const captureBreadcrumbs = (context.breadcrumbs ?? []).map(normalizeBreadcrumb);
    const allBreadcrumbs = [...this.breadcrumbs, ...captureBreadcrumbs].slice(
      -this.options.maxBreadcrumbs,
    );
    const candidate: Record<string, unknown> = {
      schemaVersion: 1,
      eventId,
      occurredAt: new Date().toISOString(),
      environment: this.options.environment,
      level,
      platform: this.options.platform,
      runtime: this.options.runtime,
      sdk: { name: SDK_NAME, version: SDK_VERSION },
      ...content,
    };

    assign(candidate, "release", this.options.release);
    assign(candidate, "serverName", this.options.serverName);
    assign(candidate, "logger", truncateOptional(context.logger, 256));
    assign(candidate, "transaction", truncateOptional(context.transaction, 512));
    assign(candidate, "traceId", truncateOptional(context.traceId, 128));
    assign(candidate, "spanId", truncateOptional(context.spanId, 128));
    assign(candidate, "tags", mergeTags(this.options.defaultTags, context.tags));
    assign(candidate, "contexts", mergeContexts(this.options.defaultContexts, context.contexts));
    assign(candidate, "user", normalizeUser(context.user));
    assign(candidate, "request", normalizeRequest(context.request));
    assign(candidate, "fingerprint", normalizeExplicitFingerprint(context.fingerprint));
    if (allBreadcrumbs.length > 0) candidate.breadcrumbs = allBreadcrumbs;

    return telemetryEnvelopeSchema.parse(candidate);
  }

  private enqueue(event: TelemetryEnvelope): void {
    if (this.queue.length >= this.options.maxQueueSize) {
      const discarded = this.queue.shift();
      if (discarded) this.discard(discarded, "queue_overflow");
    }
    this.queue.push(event);

    if (this.queue.length >= this.options.batchSize) {
      this.clearFlushTimer();
      void this.ensureDrain();
    } else {
      this.scheduleFlush();
    }
  }

  private ensureDrain(): Promise<boolean> {
    if (this.drainPromise) return this.drainPromise;

    const drain = this.drainQueue().catch((error) => {
      this.reportError(error);
      return false;
    });
    this.drainPromise = drain;
    void drain.finally(() => {
      if (this.drainPromise === drain) this.drainPromise = undefined;
      if (this.acceptingEvents && this.queue.length > 0) this.scheduleFlush();
    });
    return drain;
  }

  private async drainQueue(): Promise<boolean> {
    let allSucceeded = true;
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.options.batchSize);
      const prepared: TelemetryEnvelope[] = [];

      for (const event of batch) {
        const redacted = await this.prepareEvent(event);
        if (redacted) prepared.push(redacted);
      }

      if (prepared.length === 0) continue;
      const sent = await this.sendWithRetry(prepared);
      allSucceeded = sent && allSucceeded;
      if (!sent) {
        for (const event of prepared) this.discard(event, "transport_error");
      }
    }
    return allSucceeded;
  }

  private async prepareEvent(event: TelemetryEnvelope): Promise<TelemetryEnvelope | null> {
    let current = redactEnvelope(event, this.options.redaction);
    try {
      for (const hook of this.options.redactionHooks) {
        const result = await hook(structuredClone(current));
        if (result === null) {
          this.discard(event, "before_send");
          return null;
        }
        current = result;
      }
      return telemetryEnvelopeSchema.parse(current);
    } catch (error) {
      this.reportError(error);
      this.discard(event, "invalid_event");
      return null;
    }
  }

  private async sendWithRetry(events: readonly TelemetryEnvelope[]): Promise<boolean> {
    for (let attempt = 0; attempt <= this.options.maxRetries; attempt += 1) {
      try {
        await this.transport.send(events);
        return true;
      } catch (error) {
        this.reportError(error);
        if (attempt >= this.options.maxRetries || !isRetryableTransportError(error)) return false;
        const serverDelay = retryAfterMs(error);
        const exponentialDelay = Math.min(
          this.options.maxRetryDelayMs,
          this.options.initialRetryDelayMs * 2 ** attempt,
        );
        const baseDelay = Math.min(this.options.maxRetryDelayMs, serverDelay ?? exponentialDelay);
        const jitter = 1 + (Math.random() * 2 - 1) * this.options.retryJitter;
        await sleep(Math.max(0, Math.round(baseDelay * jitter)));
      }
    }
    return false;
  }

  private scheduleFlush(): void {
    if (this.flushTimer || !this.acceptingEvents || this.queue.length === 0) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.ensureDrain();
    }, this.options.flushIntervalMs);
    this.flushTimer.unref?.();
  }

  private clearFlushTimer(): void {
    if (!this.flushTimer) return;
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
  }

  private installIntegrations(options: ClientOptions): void {
    if (options.integrations?.unhandledRejection) {
      const onUnhandledRejection = (reason: unknown): void => {
        this.captureException(reason, {
          level: "fatal",
          mechanism: "unhandledRejection",
          handled: false,
        });
        void this.flush(Math.min(this.options.flushTimeoutMs, 2_000));
      };
      process.on("unhandledRejection", onUnhandledRejection);
      this.integrationCleanups.push(() => process.off("unhandledRejection", onUnhandledRejection));
    }

    if (options.integrations?.uncaughtException) {
      const onUncaughtException = (error: Error, origin: string): void => {
        this.captureException(error, {
          level: "fatal",
          mechanism: `uncaughtException:${origin}`,
          handled: false,
        });
        void this.flush(Math.min(this.options.flushTimeoutMs, 2_000));
      };
      process.on("uncaughtExceptionMonitor", onUncaughtException);
      this.integrationCleanups.push(() =>
        process.off("uncaughtExceptionMonitor", onUncaughtException),
      );
    }
  }

  private removeIntegrations(): void {
    for (const cleanup of this.integrationCleanups.splice(0)) cleanup();
  }

  private discard(event: TelemetryEnvelope, reason: DiscardReason): void {
    this.discardedEvents += 1;
    try {
      this.options.onDiscard?.(reason, event);
    } catch (error) {
      this.reportError(error);
    }
  }

  private reportError(error: unknown): void {
    try {
      this.options.onError?.(error);
    } catch {
      // Telemetry must never destabilize the host application.
    }
  }

  private async closeTransport(): Promise<void> {
    try {
      await this.transport.close?.();
    } catch (error) {
      this.reportError(error);
    }
  }
}

function resolveOptions(options: ClientOptions): ResolvedOptions {
  if (!options.environment.trim()) throw new TypeError("environment must not be empty");
  if (options.environment.length > 128) throw new TypeError("environment is too long");
  if (!options.apiKey.trim()) throw new TypeError("apiKey must not be empty");

  const maxBreadcrumbs = integerInRange(options.maxBreadcrumbs ?? 100, 0, 100, "maxBreadcrumbs");
  const maxQueueSize = integerInRange(options.maxQueueSize ?? 1_000, 1, 100_000, "maxQueueSize");
  const batchSize = integerInRange(options.batchSize ?? 20, 1, maxQueueSize, "batchSize");
  const retryJitter = options.retryJitter ?? 0.2;
  if (!Number.isFinite(retryJitter) || retryJitter < 0 || retryJitter > 1) {
    throw new TypeError("retryJitter must be between 0 and 1");
  }

  const hooks = options.redactionHooks
    ? Array.isArray(options.redactionHooks)
      ? options.redactionHooks
      : [options.redactionHooks]
    : [];

  return {
    environment: options.environment,
    ...(options.release ? { release: truncate(options.release, 256) } : {}),
    ...(options.serverName ? { serverName: truncate(options.serverName, 256) } : {}),
    platform: truncate(options.platform ?? "node", 128),
    runtime: truncate(options.runtime ?? `node ${process.version}`, 256),
    defaultTags: options.defaultTags ?? {},
    defaultContexts: options.defaultContexts ?? {},
    maxBreadcrumbs,
    maxQueueSize,
    batchSize,
    flushIntervalMs: positiveInteger(options.flushIntervalMs ?? 5_000, "flushIntervalMs"),
    flushTimeoutMs: positiveInteger(options.flushTimeoutMs ?? 10_000, "flushTimeoutMs"),
    maxRetries: integerInRange(options.maxRetries ?? 3, 0, 20, "maxRetries"),
    initialRetryDelayMs: positiveInteger(options.initialRetryDelayMs ?? 250, "initialRetryDelayMs"),
    maxRetryDelayMs: positiveInteger(options.maxRetryDelayMs ?? 10_000, "maxRetryDelayMs"),
    retryJitter,
    redaction: options.redaction ?? {},
    redactionHooks: hooks,
    ...(options.onDiscard ? { onDiscard: options.onDiscard } : {}),
    ...(options.onError ? { onError: options.onError } : {}),
  };
}

function asErrorLike(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      name: error.name || error.constructor.name || "Error",
      message: error.message || stringifyUnknown(error),
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  if (error && typeof error === "object") {
    const candidate = error as Record<string, unknown>;
    const name = typeof candidate.name === "string" ? candidate.name : "NonErrorException";
    const message =
      typeof candidate.message === "string" ? candidate.message : stringifyUnknown(error);
    const stack = typeof candidate.stack === "string" ? candidate.stack : undefined;
    return { name, message, ...(stack ? { stack } : {}) };
  }
  return { name: "NonErrorException", message: stringifyUnknown(error) };
}

function normalizeBreadcrumb(input: BreadcrumbInput): Breadcrumb {
  const timestamp =
    input.timestamp instanceof Date
      ? input.timestamp.toISOString()
      : input.timestamp
        ? new Date(input.timestamp).toISOString()
        : new Date().toISOString();
  return {
    timestamp,
    category: truncate(input.category, 128),
    ...(input.level ? { level: input.level } : {}),
    ...(input.message ? { message: truncate(input.message, 2_048) } : {}),
    ...(input.data ? { data: toJsonRecord(input.data) } : {}),
  };
}

function mergeTags(
  defaults: Readonly<Record<string, string>>,
  event: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  const entries = Object.entries({ ...defaults, ...event });
  if (entries.length === 0) return undefined;
  return Object.fromEntries(
    entries.map(([key, value]) => [truncate(key, 128), truncate(String(value), 1_024)]),
  );
}

function mergeContexts(
  defaults: Readonly<Record<string, unknown>>,
  event: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  return toJsonRecord({ ...defaults, ...event });
}

function normalizeUser(user: CaptureContext["user"]): CaptureContext["user"] | undefined {
  if (!user) return undefined;
  const result: NonNullable<CaptureContext["user"]> = {};
  if (user.id) result.id = truncate(user.id, 512);
  if (user.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) {
    result.email = truncate(user.email, 512);
  }
  if (user.ipAddress) result.ipAddress = truncate(user.ipAddress, 128);
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeRequest(
  request: CaptureContext["request"],
): CaptureContext["request"] | undefined {
  if (!request) return undefined;
  const result: NonNullable<CaptureContext["request"]> = {};
  if (request.method) result.method = truncate(request.method, 32);
  if (request.url) result.url = truncate(request.url, 4_096);
  if (request.route) result.route = truncate(request.route, 1_024);
  if (
    request.statusCode !== undefined &&
    Number.isInteger(request.statusCode) &&
    request.statusCode >= 100 &&
    request.statusCode <= 599
  ) {
    result.statusCode = request.statusCode;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeExplicitFingerprint(
  fingerprint: readonly string[] | undefined,
): string[] | undefined {
  const normalized = fingerprint
    ?.filter((part) => part.trim().length > 0)
    .slice(0, 20)
    .map((part) => truncate(part, 512));
  return normalized && normalized.length > 0 ? normalized : undefined;
}

function truncateOptional(value: string | undefined, maxLength: number): string | undefined {
  return value ? truncate(value, maxLength) : undefined;
}

function assign(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) target[key] = value;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}

function integerInRange(value: number, min: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}
