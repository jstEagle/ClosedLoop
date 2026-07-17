import type { JsonValue, TelemetryEnvelope } from "@closedloop/contracts";
import type { RedactionOptions } from "./types.js";

const DEFAULT_SENSITIVE_KEYS: readonly (string | RegExp)[] = [
  /authorization/i,
  /cookie/i,
  /password/i,
  /passwd/i,
  /secret/i,
  /token/i,
  /api[-_]?key/i,
  /private[-_]?key/i,
  /session/i,
];

const DEFAULT_STRING_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\b(?:sk|rk)-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
];

export function redactEnvelope(
  envelope: TelemetryEnvelope,
  options: RedactionOptions = {},
): TelemetryEnvelope {
  const replacement = options.replacement ?? "[Filtered]";
  const sensitiveKeys = [...DEFAULT_SENSITIVE_KEYS, ...(options.sensitiveKeys ?? [])];
  const stringPatterns = [...DEFAULT_STRING_PATTERNS, ...(options.stringPatterns ?? [])];
  const redacted = redactValue(
    structuredClone(envelope) as unknown as JsonValue,
    sensitiveKeys,
    stringPatterns,
    replacement,
  ) as unknown as TelemetryEnvelope;

  if (!options.sendDefaultPii && redacted.user) {
    delete redacted.user.email;
    delete redacted.user.ipAddress;
    if (!redacted.user.id) delete redacted.user;
  }

  return redacted;
}

function redactValue(
  value: JsonValue,
  sensitiveKeys: readonly (string | RegExp)[],
  stringPatterns: readonly RegExp[],
  replacement: string,
): JsonValue {
  if (typeof value === "string") {
    return stringPatterns.reduce(
      (result, pattern) => result.replace(cloneGlobalRegex(pattern), replacement),
      value,
    );
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, sensitiveKeys, stringPatterns, replacement));
  }
  if (value && typeof value === "object") {
    const result: Record<string, JsonValue> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = keyMatches(key, sensitiveKeys)
        ? replacement
        : redactValue(child, sensitiveKeys, stringPatterns, replacement);
    }
    return result;
  }
  return value;
}

function keyMatches(key: string, matchers: readonly (string | RegExp)[]): boolean {
  return matchers.some((matcher) =>
    typeof matcher === "string"
      ? key.toLowerCase() === matcher.toLowerCase()
      : cloneGlobalRegex(matcher).test(key),
  );
}

function cloneGlobalRegex(pattern: RegExp): RegExp {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return new RegExp(pattern.source, flags);
}
