import { describe, expect, it } from "vitest";
import { parseStackFrames } from "./stack.js";

describe("parseStackFrames", () => {
  it("parses V8 frames and marks Node internals and dependencies as out of app", () => {
    const frames = parseStackFrames(`TypeError: boom
    at async checkout (file:///srv/app/src/checkout.ts:12:7)
    at Object.run (/srv/app/node_modules/framework/index.js:22:3)
    at processTicksAndRejections (node:internal/process/task_queues:95:5)`);

    expect(frames).toEqual([
      {
        filename: "file:///srv/app/src/checkout.ts",
        function: "checkout",
        line: 12,
        column: 7,
        inApp: true,
      },
      {
        filename: "/srv/app/node_modules/framework/index.js",
        function: "Object.run",
        line: 22,
        column: 3,
        inApp: false,
      },
      {
        filename: "node:internal/process/task_queues",
        function: "processTicksAndRejections",
        line: 95,
        column: 5,
        inApp: false,
      },
    ]);
  });

  it("parses Firefox and Windows locations", () => {
    const frames = parseStackFrames(`handler@https://example.test/assets/app.js:10:4
    at run (C:\\work\\src\\worker.ts:8:2)`);

    expect(frames[0]).toMatchObject({
      filename: "https://example.test/assets/app.js",
      function: "handler",
      line: 10,
      column: 4,
    });
    expect(frames[1]).toMatchObject({
      filename: "C:\\work\\src\\worker.ts",
      function: "run",
      line: 8,
      column: 2,
    });
  });

  it("supports explicit in-app overrides and frame limits", () => {
    const frames = parseStackFrames(
      `Error: boom
      at app (/srv/node_modules/ours/index.js:1:2)
      at other (/srv/src/other.js:2:3)`,
      { inAppIncludes: ["node_modules/ours"], maxFrames: 1 },
    );

    expect(frames).toHaveLength(1);
    expect(frames[0]?.inApp).toBe(true);
  });
});
