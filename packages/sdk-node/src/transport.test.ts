import type { TelemetryEnvelope } from "@closedloop/contracts";
import { describe, expect, it, vi } from "vitest";
import { HttpTransport } from "./transport.js";

const event = {
  schemaVersion: 1,
  eventId: "9a3ff018-07d8-4e95-877b-c042f5378b95",
  occurredAt: "2026-07-17T00:00:00.000Z",
  environment: "test",
  level: "error",
  message: "boom",
  platform: "node",
  sdk: { name: "closedloop.node", version: "0.1.0" },
} satisfies TelemetryEnvelope;

describe("HttpTransport", () => {
  it("posts one envelope per request with project-key authorization", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    const transport = new HttpTransport({
      endpoint: "https://closedloop.test/control-plane",
      apiKey: "ingest_secret",
      fetch: fetchMock,
    });

    await transport.send([event, { ...event, eventId: "db287bfa-eac2-4f78-9389-20ae016f54b4" }]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://closedloop.test/control-plane/v1/envelopes",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer ingest_secret" }),
      }),
    );
  });

  it("marks server and rate-limit responses as retryable", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("later", { status: 429, headers: { "retry-after": "2" } }));
    const transport = new HttpTransport({
      endpoint: "https://closedloop.test",
      apiKey: "ingest_secret",
      fetch: fetchMock,
    });

    await expect(transport.send([event])).rejects.toMatchObject({
      retryable: true,
      retryAfterMs: 2_000,
      status: 429,
    });
  });
});
