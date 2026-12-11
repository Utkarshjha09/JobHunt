// AES-256-GCM. Format "v1:" + base64(iv[12] | ciphertext | tag[16]) — the same layout Python's
// cryptography AESGCM produces, so the worker can decrypt what the server stores and vice versa.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "./env.js";

const key = Buffer.from(env.encryptionKey, "hex");
if (key.length !== 32) throw new Error("ENCRYPTION_KEY must be 64 hex characters (32 bytes)");

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, ct, c.getAuthTag()]).toString("base64");
}

export function decrypt(blob: string): string {
  const raw = Buffer.from(blob.replace(/^v1:/, ""), "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ct = raw.subarray(12, raw.length - 16);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
