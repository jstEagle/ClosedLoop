import type { JsonValue } from "@closedloop/contracts";
import type { SerializationOptions } from "./types.js";

const DEFAULTS: Required<SerializationOptions> = {
  maxDepth: 8,
  maxProperties: 100,
  maxArrayLength: 100,
  maxStringLength: 8_192,
};

export function toJsonValue(value: unknown, options: SerializationOptions = {}): JsonValue {
  const limits = { ...DEFAULTS, ...options };
  return serialize(value, limits, new WeakSet<object>(), 0);
}

export function toJsonRecord(
  value: Readonly<Record<string, unknown>> | undefined,
  options: SerializationOptions = {},
): Record<string, JsonValue> | undefined {
  if (!value) return undefined;
  const serialized = toJsonValue(value, options);
  return isJsonRecord(serialized) ? serialized : undefined;
}

export function stringifyUnknown(value: unknown, maxLength = 8_192): string {
  if (typeof value === "string") return truncate(value, maxLength) || "Unknown exception";
  if (value === null) return "null";
  if (value === undefined) return "undefined";

  try {
    const serialized = JSON.stringify(toJsonValue(value));
    if (serialized) return truncate(serialized, maxLength);
  } catch {
    // Fall through to the language-level conversion.
  }

  try {
    return truncate(String(value), maxLength) || "Unknown exception";
  } catch {
    return "Unserializable exception";
  }
}

export function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

function serialize(
  value: unknown,
  limits: Required<SerializationOptions>,
  seen: WeakSet<object>,
  depth: number,
): JsonValue {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return truncate(value, limits.maxStringLength);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint" || typeof value === "symbol" || typeof value === "function") {
    return String(value);
  }
  if (value === undefined) return "[undefined]";
  if (depth >= limits.maxDepth) return "[MaxDepth]";
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[Circular]";

  seen.add(value);
  try {
    if (value instanceof Date) return value.toISOString();
    if (value instanceof RegExp) return String(value);
    if (value instanceof Error) {
      return serializeError(value, limits, seen, depth);
    }
    if (Array.isArray(value)) {
      return value
        .slice(0, limits.maxArrayLength)
        .map((item) => serialize(item, limits, seen, depth + 1));
    }
    if (value instanceof Map) {
      return serialize(
        Object.fromEntries([...value.entries()].slice(0, limits.maxProperties)),
        limits,
        seen,
        depth + 1,
      );
    }
    if (value instanceof Set) {
      return serialize([...value].slice(0, limits.maxArrayLength), limits, seen, depth + 1);
    }

    const result: Record<string, JsonValue> = {};
    for (const key of Object.keys(value).slice(0, limits.maxProperties)) {
      try {
        result[key] = serialize((value as Record<string, unknown>)[key], limits, seen, depth + 1);
      } catch {
        result[key] = "[Thrown while reading]";
      }
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

function serializeError(
  error: Error,
  limits: Required<SerializationOptions>,
  seen: WeakSet<object>,
  depth: number,
): JsonValue {
  const result: Record<string, JsonValue> = {
    name: truncate(error.name, limits.maxStringLength),
    message: truncate(error.message, limits.maxStringLength),
  };
  if (error.stack) result.stack = truncate(error.stack, limits.maxStringLength);
  for (const key of Object.keys(error).slice(0, limits.maxProperties)) {
    result[key] = serialize(
      (error as unknown as Record<string, unknown>)[key],
      limits,
      seen,
      depth + 1,
    );
  }
  return result;
}

function isJsonRecord(value: JsonValue): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
