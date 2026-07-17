import { randomUUID } from "node:crypto";
import type { EventLevel } from "@closedloop/contracts";
import { TelemetryClient } from "./client.js";
import type {
  BreadcrumbInput,
  CaptureContext,
  ClientOptions,
  MessageCaptureContext,
} from "./types.js";

let currentClient: TelemetryClient | undefined;

export function init(options: ClientOptions): TelemetryClient {
  const previous = currentClient;
  const client = new TelemetryClient(options);
  currentClient = client;
  if (previous) void previous.close();
  return client;
}

export function getCurrentClient(): TelemetryClient | undefined {
  return currentClient;
}

export function captureException(error: unknown, context?: CaptureContext): string {
  return currentClient?.captureException(error, context) ?? randomUUID();
}

export function captureMessage(message: string, context?: MessageCaptureContext): string;
export function captureMessage(
  message: string,
  level?: EventLevel,
  context?: MessageCaptureContext,
): string;
export function captureMessage(
  message: string,
  levelOrContext: EventLevel | MessageCaptureContext = "info",
  context: MessageCaptureContext = {},
): string {
  if (!currentClient) return randomUUID();
  return typeof levelOrContext === "string"
    ? currentClient.captureMessage(message, levelOrContext, context)
    : currentClient.captureMessage(message, levelOrContext);
}

export function addBreadcrumb(breadcrumb: BreadcrumbInput): void {
  currentClient?.addBreadcrumb(breadcrumb);
}

export async function flush(timeoutMs?: number): Promise<boolean> {
  if (!currentClient) return true;
  return timeoutMs === undefined ? currentClient.flush() : currentClient.flush(timeoutMs);
}

export async function close(timeoutMs?: number): Promise<boolean> {
  const client = currentClient;
  if (!client) return true;
  currentClient = undefined;
  return timeoutMs === undefined ? client.close() : client.close(timeoutMs);
}
