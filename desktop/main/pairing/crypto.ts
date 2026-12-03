// Opening the sealed device key (ADR 0006). The server seals the 32 key bytes under a key
// derived from the OPAQUE session key and the certificate fingerprint:
//   HKDF-SHA256(ikm = base64url(sessionKey), salt = utf8(fingerprint hex), info = "ade-device-key")
//   AES-256-GCM, 12-byte iv, 16-byte tag appended to the ciphertext, both base64.
import { createDecipheriv, hkdfSync } from "node:crypto";

export type Sealed = { iv: string; ciphertext: string };

export const DEVICE_KEY_BYTES = 32;
const TAG_BYTES = 16;
const IV_BYTES = 12;

export function isSealed(value: unknown): value is Sealed {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return typeof s["iv"] === "string" && typeof s["ciphertext"] === "string";
}

/** The raw 32-byte device key. Throws when it does not open or has the wrong shape. */
export function unsealDeviceKey({ sessionKey, fingerprint, sealed }: { sessionKey: string; fingerprint: string; sealed: Sealed }): Buffer {
  const key = Buffer.from(
    hkdfSync("sha256", Buffer.from(sessionKey, "base64url"), Buffer.from(fingerprint, "utf8"), Buffer.from("ade-device-key", "utf8"), 32),
  );
  const iv = Buffer.from(sealed.iv, "base64");
  const data = Buffer.from(sealed.ciphertext, "base64");
  if (iv.length !== IV_BYTES || data.length !== DEVICE_KEY_BYTES + TAG_BYTES) throw new Error("The sealed device key has the wrong size.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
  const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - TAG_BYTES)), decipher.final()]);
  if (plain.length !== DEVICE_KEY_BYTES) throw new Error("The device key has the wrong size.");
  return plain;
}

/** The value of the `ade_device` cookie and `x-ade-device` header. */
export const credentialString = (deviceId: string, key: Buffer | Uint8Array): string => `${deviceId}.${Buffer.from(key).toString("base64url")}`;
