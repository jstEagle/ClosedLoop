import type { EventLevel, JsonValue, TelemetryEnvelope } from "@closedloop/contracts";

export interface Transport {
  /** The client supplies at most `batchSize` events; transports may send them individually. */
  send(events: readonly TelemetryEnvelope[]): Promise<void>;
  close?(): Promise<void>;
}

export interface IntegrationOptions {
  /** Observe rejected promises. Off by default because installing a listener affects Node semantics. */
  unhandledRejection?: boolean;
  /** Observe fatal exceptions through `uncaughtExceptionMonitor`, without swallowing them. */
  uncaughtException?: boolean;
}

export interface RedactionOptions {
  /** Case-insensitive field names that should be replaced recursively. */
  sensitiveKeys?: readonly (string | RegExp)[];
  /** String patterns that should be replaced anywhere in an envelope. */
  stringPatterns?: readonly RegExp[];
  replacement?: string;
  /** Email and IP address are omitted by default. */
  sendDefaultPii?: boolean;
}

export type RedactionHook = (
  envelope: TelemetryEnvelope,
) => TelemetryEnvelope | null | Promise<TelemetryEnvelope | null>;

export type DiscardReason = "before_send" | "invalid_event" | "queue_overflow" | "transport_error";

export interface ClientOptions {
  /** Base control-plane URL. Events are sent to `${endpoint}/v1/envelopes`. */
  endpoint: string;
  /** Project-scoped ingestion credential. */
  apiKey: string;
  environment: string;
  release?: string;
  serverName?: string;
  platform?: string;
  runtime?: string;
  defaultTags?: Readonly<Record<string, string>>;
  defaultContexts?: Readonly<Record<string, unknown>>;
  maxBreadcrumbs?: number;
  maxQueueSize?: number;
  batchSize?: number;
  flushIntervalMs?: number;
  flushTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  initialRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  retryJitter?: number;
  integrations?: IntegrationOptions;
  redaction?: RedactionOptions;
  redactionHooks?: RedactionHook | readonly RedactionHook[];
  transport?: Transport;
  onDiscard?: (reason: DiscardReason, event: TelemetryEnvelope) => void;
  onError?: (error: unknown) => void;
}

export interface BreadcrumbInput {
  timestamp?: string | Date;
  category: string;
  level?: EventLevel;
  message?: string;
  data?: Readonly<Record<string, unknown>>;
}

export interface CaptureContext {
  level?: EventLevel;
  logger?: string;
  transaction?: string;
  traceId?: string;
  spanId?: string;
  tags?: Readonly<Record<string, string>>;
  contexts?: Readonly<Record<string, unknown>>;
  user?: {
    id?: string;
    email?: string;
    ipAddress?: string;
  };
  request?: {
    method?: string;
    url?: string;
    route?: string;
    statusCode?: number;
  };
  fingerprint?: readonly string[];
  breadcrumbs?: readonly BreadcrumbInput[];
  mechanism?: string;
  handled?: boolean;
}

export interface MessageCaptureContext extends CaptureContext {
  level?: EventLevel;
}

export interface SerializationOptions {
  maxDepth?: number;
  maxProperties?: number;
  maxArrayLength?: number;
  maxStringLength?: number;
}

export type JsonObject = Record<string, JsonValue>;
