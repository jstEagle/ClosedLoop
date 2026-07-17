import type { TelemetryEnvelope } from "@closedloop/contracts";
import type { Transport } from "./types.js";

export interface HttpTransportOptions {
  endpoint: string;
  apiKey: string;
  requestTimeoutMs?: number;
  fetch?: typeof fetch;
}

export class TransportError extends Error {
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly status?: number;

  constructor(
    message: string,
    options: { retryable: boolean; retryAfterMs?: number; status?: number; cause?: unknown },
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "TransportError";
    this.retryable = options.retryable;
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
    if (options.status !== undefined) this.status = options.status;
  }
}

export class HttpTransport implements Transport {
  readonly ingestionUrl: string;
  private readonly apiKey: string;
  private readonly fetchImplementation: typeof fetch;
  private readonly requestTimeoutMs: number;

  constructor(options: HttpTransportOptions) {
    const endpoint = parseEndpoint(options.endpoint);
    if (!options.apiKey.trim()) throw new TypeError("apiKey must not be empty");

    this.ingestionUrl = new URL("v1/envelopes", ensureTrailingSlash(endpoint.href)).href;
    this.apiKey = options.apiKey;
    this.fetchImplementation = options.fetch ?? globalThis.fetch;
    this.requestTimeoutMs = positiveInteger(options.requestTimeoutMs ?? 10_000, "requestTimeoutMs");
  }

  async send(events: readonly TelemetryEnvelope[]): Promise<void> {
    const results = await Promise.allSettled(events.map((event) => this.sendOne(event)));
    const rejection = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (rejection) throw rejection.reason;
  }

  private async sendOne(event: TelemetryEnvelope): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImplementation(this.ingestionUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
          "user-agent": "closedloop-node/0.1.0",
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      throw new TransportError("ClosedLoop ingestion request failed", {
        retryable: true,
        cause: error,
      });
    }

    if (response.ok) return;

    const body = (await response.text().catch(() => "")).slice(0, 1_024);
    const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
    throw new TransportError(
      `ClosedLoop ingestion returned HTTP ${response.status}${body ? `: ${body}` : ""}`,
      {
        retryable: isRetryableStatus(response.status),
        ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
        status: response.status,
      },
    );
  }
}

export function isRetryableTransportError(error: unknown): boolean {
  return error instanceof TransportError ? error.retryable : true;
}

export function retryAfterMs(error: unknown): number | undefined {
  return error instanceof TransportError ? error.retryAfterMs : undefined;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - Date.now());
}

function parseEndpoint(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new TypeError("endpoint must be an absolute HTTP(S) URL", { cause: error });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("endpoint must use HTTP or HTTPS");
  }
  return url;
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}
