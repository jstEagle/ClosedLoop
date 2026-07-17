const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface TimestampCursor {
  id: string;
  timestamp: Date;
}

export function encodeTimestampCursor(cursor: TimestampCursor): string {
  return Buffer.from(
    JSON.stringify({ id: cursor.id, timestamp: cursor.timestamp.toISOString() }),
    "utf8",
  ).toString("base64url");
}

export function decodeTimestampCursor(encoded: string): TimestampCursor {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
  } catch {
    throw new InvalidCursorError();
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidCursorError();
  }

  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    !UUID_PATTERN.test(record.id) ||
    typeof record.timestamp !== "string"
  ) {
    throw new InvalidCursorError();
  }

  const timestamp = new Date(record.timestamp);
  if (!Number.isFinite(timestamp.valueOf()) || timestamp.toISOString() !== record.timestamp) {
    throw new InvalidCursorError();
  }

  return { id: record.id, timestamp };
}

export function normalizePageLimit(limit: number | undefined, maximum = 100): number {
  if (limit === undefined) {
    return Math.min(50, maximum);
  }

  if (!Number.isInteger(limit) || limit <= 0 || limit > maximum) {
    throw new RangeError(`Page limit must be an integer between 1 and ${maximum}`);
  }

  return limit;
}

export class InvalidCursorError extends Error {
  constructor() {
    super("The pagination cursor is invalid");
    this.name = "InvalidCursorError";
  }
}
