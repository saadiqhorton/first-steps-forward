// The FSF Desktop side of pairing, written out as the ADR describes it, for the server's tests.
// Everything here is the real @serenity-kit/opaque; nothing is mocked.
import { createDecipheriv, createHash, hkdfSync } from "node:crypto";

const opaque = await import("@serenity-kit/opaque");
await opaque.ready;

/** The OPAQUE client identity this client sends, the same value the server registers. */
export const CLIENT_IDENTITY = "fsf";

/**
 * The OPAQUE identities for the certificate the client actually saw. `client` exists so a test can
 * play a client built before the rename, which no longer pairs.
 */
export const identifiers = (fingerprint, client = CLIENT_IDENTITY) => ({
  client,
  server: fingerprint,
});

/** SHA-256 hex of a DER certificate (what the client computes from the peer certificate). */
export const fingerprintOfDer = (der) => createHash("sha256").update(der).digest("hex");

export const startLogin = (password) => opaque.client.startLogin({ password });

/** @returns {{ finishLoginRequest: string, sessionKey: string } | undefined} undefined: refused */
export function finishLogin({
  clientLoginState,
  loginResponse,
  password,
  fingerprint,
  client = CLIENT_IDENTITY,
}) {
  try {
    return opaque.client.finishLogin({
      clientLoginState,
      loginResponse,
      password,
      identifiers: identifiers(fingerprint, client),
    });
  } catch {
    return undefined;
  }
}

/** Opens `sealed` ({ iv, ciphertext } in base64) the way the ADR says; throws if it does not open. */
export function unseal({ sessionKey, fingerprint, sealed }) {
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(sessionKey, "base64url"),
      Buffer.from(fingerprint, "utf8"),
      Buffer.from("fsf-device-key", "utf8"),
      32,
    ),
  );
  const data = Buffer.from(sealed.ciphertext, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
}
