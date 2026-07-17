import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalFingerprintParts,
  computeEventFingerprint,
  fingerprintCanonicalJson,
} from "./fingerprint.js";

describe("computeEventFingerprint", () => {
  it("uses explicit parts verbatim and ignores whitespace-only parts", () => {
    const input = {
      fingerprint: ["checkout", "  preserve me  ", "   "],
      message: "this does not participate",
    };

    expect(canonicalFingerprintParts(input)).toEqual([
      "closedloop",
      1,
      "explicit",
      "checkout",
      "  preserve me  ",
    ]);
    expect(computeEventFingerprint(input)).toBe(
      createHash("sha256").update(fingerprintCanonicalJson(input)).digest("hex"),
    );
  });

  it("normalizes volatile messages and deployment-specific path prefixes", () => {
    const first = computeEventFingerprint({
      exception: {
        type: "TypeError",
        value: "User 42 failed at 2026-07-17T12:14:22Z (a86e08d2-b7b7-4af7-8e4a-43c873eba31a)",
        frames: [
          {
            filename: "/Users/alice/project/apps/api/src/checkout.ts",
            function: "async checkout",
            inApp: true,
          },
        ],
      },
    });
    const second = computeEventFingerprint({
      exception: {
        type: " typeerror ",
        value: "User 999 failed at 2027-01-02T03:04:05Z (34d46db8-b0d7-49a6-a586-e12cd35a6eae)",
        frames: [
          {
            filename: "/app/apps/api/src/checkout.ts?build=2",
            function: "checkout",
            inApp: true,
          },
        ],
      },
    });

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it("uses only the first three in-app frames", () => {
    const base = {
      exception: {
        type: "Error",
        value: "boom",
        frames: [
          { filename: "node:internal/process/task_queues", function: "tick", inApp: false },
          { filename: "/app/src/a.ts", function: "a", inApp: true },
          { filename: "/app/src/b.ts", function: "b", inApp: true },
          { filename: "/app/src/c.ts", function: "c", inApp: true },
          { filename: "/app/src/ignored.ts", function: "ignored", inApp: true },
        ],
      },
    };
    const changedIgnoredFrames = {
      exception: {
        ...base.exception,
        frames: [
          { filename: "node:other-internal", function: "other", inApp: false },
          ...base.exception.frames.slice(1, 4),
          { filename: "/app/src/different.ts", function: "different", inApp: true },
        ],
      },
    };

    expect(computeEventFingerprint(base)).toBe(computeEventFingerprint(changedIgnoredFrames));
  });

  it("groups message events without pretending they are exceptions", () => {
    expect(computeEventFingerprint({ message: "Job 123 failed" })).toBe(
      computeEventFingerprint({ message: "job 987 failed" }),
    );
  });
});
