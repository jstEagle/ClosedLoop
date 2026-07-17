import { describe, expect, it } from "vitest";
import {
  decodeTimestampCursor,
  encodeTimestampCursor,
  InvalidCursorError,
  normalizePageLimit,
} from "./cursor.js";

describe("timestamp cursors", () => {
  it("round trips an exact keyset cursor", () => {
    const cursor = {
      id: "018f47b2-5d52-7f91-a3ea-b166cd0bdf69",
      timestamp: new Date("2026-07-17T01:23:45.678Z"),
    };
    expect(decodeTimestampCursor(encodeTimestampCursor(cursor))).toEqual(cursor);
  });

  it("rejects malformed cursors", () => {
    expect(() => decodeTimestampCursor("%%%")).toThrow(InvalidCursorError);
    expect(() => decodeTimestampCursor(Buffer.from("{}", "utf8").toString("base64url"))).toThrow(
      InvalidCursorError,
    );
  });

  it("bounds page sizes", () => {
    expect(normalizePageLimit(undefined)).toBe(50);
    expect(normalizePageLimit(100)).toBe(100);
    expect(() => normalizePageLimit(101)).toThrow(RangeError);
  });
});
