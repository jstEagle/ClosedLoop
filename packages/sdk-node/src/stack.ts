import type { StackFrame } from "@closedloop/contracts";
import { truncate } from "./serialize.js";

export interface StackParserOptions {
  inAppIncludes?: readonly string[];
  inAppExcludes?: readonly string[];
  maxFrames?: number;
}

const DEFAULT_EXCLUDES = ["node:internal", "internal/", "/node_modules/", "<anonymous>"];

/** Parse V8/Node and Firefox-style stack lines, preserving top-frame-first order. */
export function parseStackFrames(
  stack: string | undefined,
  options: StackParserOptions = {},
): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  const maxFrames = clampInteger(options.maxFrames ?? 200, 0, 200);

  for (const line of stack.split("\n")) {
    if (frames.length >= maxFrames) break;
    const parsed = parseStackLine(line);
    if (!parsed) continue;
    const filename = truncate(parsed.filename, 2_048);
    frames.push({
      filename,
      ...(parsed.function ? { function: truncate(parsed.function, 512) } : {}),
      ...(parsed.line !== undefined ? { line: parsed.line } : {}),
      ...(parsed.column !== undefined ? { column: parsed.column } : {}),
      inApp: isInAppFrame(filename, options),
    });
  }

  return frames;
}

export function isInAppFrame(filename: string, options: StackParserOptions = {}): boolean {
  const normalized = filename.replaceAll("\\", "/");
  if (options.inAppIncludes?.some((entry) => normalized.includes(normalizePath(entry)))) {
    return true;
  }

  const excludes = [...DEFAULT_EXCLUDES, ...(options.inAppExcludes ?? [])];
  return !excludes.some((entry) => normalized.includes(normalizePath(entry)));
}

interface ParsedStackLine {
  filename: string;
  function?: string;
  line?: number;
  column?: number;
}

function parseStackLine(line: string): ParsedStackLine | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("at ")) {
    return parseV8StackLine(trimmed.slice(3));
  }

  const at = trimmed.lastIndexOf("@");
  if (at >= 0) {
    const location = parseLocation(trimmed.slice(at + 1));
    if (!location) return undefined;
    const callable = cleanCallable(trimmed.slice(0, at));
    return { ...location, ...(callable ? { function: callable } : {}) };
  }

  return undefined;
}

function parseV8StackLine(value: string): ParsedStackLine | undefined {
  let callable: string | undefined;
  let locationText = value;

  if (value.endsWith(")")) {
    const open = value.lastIndexOf(" (");
    if (open >= 0) {
      callable = cleanCallable(value.slice(0, open));
      locationText = value.slice(open + 2, -1);
    }
  }

  // V8 sometimes prints `async file:///...` without parentheses.
  if (!callable && locationText.startsWith("async ")) {
    locationText = locationText.slice("async ".length);
  }

  const location = parseLocation(locationText);
  if (!location) return undefined;
  return { ...location, ...(callable ? { function: callable } : {}) };
}

function parseLocation(value: string): ParsedStackLine | undefined {
  if (value === "native") return undefined;
  const match = /^(.*):(\d+):(\d+)$/.exec(value);
  if (!match?.[1] || !match[2] || !match[3]) return undefined;

  const line = Number.parseInt(match[2], 10);
  const column = Number.parseInt(match[3], 10);
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column)) return undefined;

  return {
    filename: match[1],
    line,
    column,
  };
}

function cleanCallable(value: string): string | undefined {
  const callable = value.trim().replace(/^(?:async|new)\s+/, "");
  return callable || undefined;
}

function normalizePath(value: string): string {
  return value.replaceAll("\\", "/");
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
