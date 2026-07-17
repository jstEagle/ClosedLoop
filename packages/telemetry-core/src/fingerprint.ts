import { createHash } from "node:crypto";
import type { StackFrame, TelemetryEnvelope } from "@closedloop/contracts";

export const FINGERPRINT_ALGORITHM_VERSION = 1 as const;
export const DEFAULT_FINGERPRINT_FRAME_COUNT = 3;
const ANSI_ESCAPE_SEQUENCE_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

export type FingerprintInput = Pick<TelemetryEnvelope, "exception" | "fingerprint" | "message">;

/**
 * Returns the canonical array that is hashed for issue grouping.
 *
 * Keeping the version and grouping mode in the input means future algorithms can
 * coexist without silently regrouping old events. JSON arrays provide an
 * unambiguous, length-delimited encoding for every component.
 */
export function canonicalFingerprintParts(input: FingerprintInput): readonly unknown[] {
  const explicit = input.fingerprint?.filter((part) => part.trim().length > 0);
  if (explicit && explicit.length > 0) {
    return ["closedloop", FINGERPRINT_ALGORITHM_VERSION, "explicit", ...explicit];
  }

  const exceptionType = normalizeFingerprintText(input.exception?.type ?? "message");
  const message = normalizeFingerprintMessage(input.exception?.value ?? input.message ?? "");
  const frames = (input.exception?.frames ?? [])
    .filter((frame) => frame.inApp === true)
    .slice(0, DEFAULT_FINGERPRINT_FRAME_COUNT)
    .map(normalizeFingerprintFrame);

  return [
    "closedloop",
    FINGERPRINT_ALGORITHM_VERSION,
    "automatic",
    exceptionType,
    message,
    ...frames,
  ];
}

export function fingerprintCanonicalJson(input: FingerprintInput): string {
  return JSON.stringify(canonicalFingerprintParts(input));
}

export function computeEventFingerprint(input: FingerprintInput): string {
  return createHash("sha256").update(fingerprintCanonicalJson(input), "utf8").digest("hex");
}

export function normalizeFingerprintText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeFingerprintMessage(value: string): string {
  return normalizeFingerprintText(value)
    .replace(ANSI_ESCAPE_SEQUENCE_PATTERN, "")
    .replace(
      /\b\d{4}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})\b/gi,
      "<timestamp>",
    )
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      "<uuid>",
    )
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<hash>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "<number>")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeFingerprintFrame(frame: StackFrame): string {
  const callable = normalizeFrameCallable(frame.function ?? frame.module ?? "<anonymous>");
  const filename = normalizeFrameFilename(frame.filename ?? "<unknown>");
  return `${callable}@${filename}`;
}

function normalizeFrameCallable(value: string): string {
  return value
    .trim()
    .replace(/^(?:async|new)\s+/, "")
    .replace(/\s+/g, " ");
}

function normalizeFrameFilename(value: string): string {
  let filename = value
    .trim()
    .replace(/^file:\/\//i, "")
    .replaceAll("\\", "/");
  filename = filename.replace(/[?#].*$/, "").replace(/\/+/, "/");

  try {
    if (/^https?:\/\//i.test(filename)) {
      filename = new URL(filename).pathname;
    }
  } catch {
    // Keep malformed URLs deterministic instead of rejecting the entire event.
  }

  const stableRoot = filename.match(/\/(apps|packages|src|lib|server)\/(.+)$/);
  if (stableRoot?.[1] && stableRoot[2]) {
    return `${stableRoot[1]}/${stableRoot[2]}`;
  }

  const segments = filename.split("/").filter(Boolean);
  if (segments.length > 4) {
    return segments.slice(-4).join("/");
  }

  return filename.replace(/^\/+/, "") || "<unknown>";
}
