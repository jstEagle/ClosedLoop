import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const API_KEY_MARKER = "clp";
const KEY_ID_BYTES = 9;
const KEY_SECRET_BYTES = 32;
const KEY_ID_LENGTH = 12;
const KEY_SECRET_LENGTH = 43;
const API_KEY_PATTERN = new RegExp(
  `^${API_KEY_MARKER}_([A-Za-z0-9_-]{${KEY_ID_LENGTH}})_([A-Za-z0-9_-]{${KEY_SECRET_LENGTH}})$`,
);

export interface GeneratedProjectApiKey {
  hash: Uint8Array;
  key: string;
  prefix: string;
}

export function generateProjectApiKey(): GeneratedProjectApiKey {
  const id = randomBytes(KEY_ID_BYTES).toString("base64url");
  const secret = randomBytes(KEY_SECRET_BYTES).toString("base64url");
  const key = `${API_KEY_MARKER}_${id}_${secret}`;

  return {
    hash: hashProjectApiKey(key),
    key,
    prefix: `${API_KEY_MARKER}_${id}`,
  };
}

export function getProjectApiKeyPrefix(candidate: string): string | null {
  const match = API_KEY_PATTERN.exec(candidate);
  const id = match?.[1];
  return id === undefined ? null : `${API_KEY_MARKER}_${id}`;
}

export function hashProjectApiKey(candidate: string): Uint8Array {
  return createHash("sha256").update(candidate, "utf8").digest();
}

export function verifyProjectApiKey(candidate: string, expectedHash: Uint8Array): boolean {
  const actualHash = hashProjectApiKey(candidate);
  if (expectedHash.byteLength !== actualHash.byteLength) {
    return false;
  }

  return timingSafeEqual(Buffer.from(actualHash), Buffer.from(expectedHash));
}

export function maskProjectApiKey(prefix: string): string {
  return `${prefix}_********`;
}
