import { describe, expect, it } from "vitest";
import {
  generateProjectApiKey,
  getProjectApiKeyPrefix,
  hashProjectApiKey,
  verifyProjectApiKey,
} from "./api-keys.js";

describe("project API keys", () => {
  it("generates a one-time key with a searchable non-secret prefix", () => {
    const generated = generateProjectApiKey();

    expect(generated.key).toMatch(/^clp_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/);
    expect(getProjectApiKeyPrefix(generated.key)).toBe(generated.prefix);
    expect(generated.hash).toHaveLength(32);
    expect(verifyProjectApiKey(generated.key, generated.hash)).toBe(true);
  });

  it("rejects altered and malformed keys", () => {
    const generated = generateProjectApiKey();
    const altered = `${generated.key.slice(0, -1)}${generated.key.endsWith("a") ? "b" : "a"}`;

    expect(verifyProjectApiKey(altered, generated.hash)).toBe(false);
    expect(getProjectApiKeyPrefix("not-a-key")).toBeNull();
    expect(verifyProjectApiKey(generated.key, new Uint8Array(8))).toBe(false);
  });

  it("hashes keys deterministically", () => {
    const key = generateProjectApiKey().key;
    expect(hashProjectApiKey(key)).toEqual(hashProjectApiKey(key));
  });
});
