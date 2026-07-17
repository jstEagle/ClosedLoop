import type { AgentEvent, AgentEventHandler, AgentEventInput, AgentProviderId } from "./types.js";

export interface EventEmitterOptions {
  readonly jobId: string;
  readonly provider: AgentProviderId;
  readonly onEvent?: AgentEventHandler;
  readonly timestampForSequence?: (sequence: number) => string;
}

export class AgentEventEmitter {
  private sequence = 0;

  constructor(private readonly options: EventEmitterOptions) {}

  async emit(input: AgentEventInput): Promise<AgentEvent> {
    const sequence = this.sequence++;
    const event = {
      ...input,
      jobId: this.options.jobId,
      provider: this.options.provider,
      sequence,
      occurredAt: this.options.timestampForSequence?.(sequence) ?? new Date().toISOString(),
    } as AgentEvent;
    await this.options.onEvent?.(event);
    return event;
  }
}

export function deterministicTimestamp(sequence: number): string {
  return new Date(Date.UTC(2000, 0, 1, 0, 0, 0, sequence)).toISOString();
}

export class JsonLineDecoder {
  private buffer = "";

  constructor(private readonly maximumLineLength = 1_000_000) {}

  push(chunk: string): readonly string[] {
    this.buffer += chunk;
    if (this.buffer.length > this.maximumLineLength && !this.buffer.includes("\n")) {
      throw new Error("Provider JSONL line exceeded the configured limit");
    }
    const lines = this.buffer.split(/\r?\n/u);
    this.buffer = lines.pop() ?? "";
    const nonempty = lines.filter((line) => line.trim().length > 0);
    if (nonempty.some((line) => line.length > this.maximumLineLength)) {
      throw new Error("Provider JSONL line exceeded the configured limit");
    }
    return nonempty;
  }

  finish(): readonly string[] {
    const line = this.buffer;
    this.buffer = "";
    return line.trim() ? [line] : [];
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function optionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
