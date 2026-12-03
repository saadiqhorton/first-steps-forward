// The desktop half of pairing (ADR 0006): OPAQUE login over a pinned TLS connection, then the
// sealed device key. The password never leaves this process except as OPAQUE messages.
// Mirrors src/local/pairing-client.test-helper.mjs, which is the server's own client.
import { isSealed, unsealDeviceKey } from "./crypto.ts";
import { failureFor, MISMATCH, PairError, WRONG_PASSWORD } from "./errors.ts";

export type PairRequest = (path: "/api/pair/start" | "/api/pair/finish", json: unknown) => Promise<{ status: number; body: string; retryAfter?: string | undefined }>;

export const CLIENT_IDENTITY = "ade";

type Opaque = typeof import("@serenity-kit/opaque");
let loading: Promise<Opaque> | null = null;
/** @serenity-kit/opaque 1.1.0 (WASM), the same version as the server. */
export function loadOpaque(): Promise<Opaque> {
  loading ??= (async () => {
    const mod = (await import("@serenity-kit/opaque")) as Opaque & { default?: Opaque };
    const opaque = mod.client ? mod : (mod.default as Opaque);
    await opaque.ready;
    return opaque;
  })();
  return loading;
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * Pair with the server whose certificate has `fingerprint` (the one observed on the TLS socket).
 * `announced` is the fingerprint the server's plain-HTTP hello claimed: never trusted, only
 * used to word a failure, because OPAQUE reports a wrong password and a wrong certificate alike.
 */
export async function pairWithServer({
  password,
  deviceName,
  fingerprint,
  announced = null,
  request,
}: {
  password: string;
  deviceName: string;
  fingerprint: string;
  announced?: string | null;
  request: PairRequest;
}): Promise<{ deviceId: string; key: string }> {
  const opaque = await loadOpaque();
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
  const start = await request("/api/pair/start", { deviceName, startLoginRequest });
  const startBody = parse(start.body);
  const startFailure = failureFor(start.status, startBody);
  if (startFailure) throw startFailure;
  const { loginId, loginResponse } = (startBody ?? {}) as Record<string, unknown>;
  if (typeof loginId !== "string" || typeof loginResponse !== "string")
    throw new PairError("server-error", "The server's pairing answer wasn't what ADE Desktop expects.");

  let finished: { finishLoginRequest: string; sessionKey: string } | undefined;
  try {
    finished = opaque.client.finishLogin({
      clientLoginState,
      loginResponse,
      password,
      identifiers: { client: CLIENT_IDENTITY, server: fingerprint },
    });
  } catch {
    finished = undefined;
  }
  // Undefined means the OPAQUE proof failed: a wrong password, or a server identity that is not
  // the one the password was registered with (someone else's certificate). Nothing is sent.
  if (!finished) {
    if (announced && announced !== fingerprint) throw new PairError("mismatch", MISMATCH);
    throw new PairError("wrong-password", WRONG_PASSWORD);
  }

  const done = await request("/api/pair/finish", { loginId, finishLoginRequest: finished.finishLoginRequest });
  const doneBody = parse(done.body);
  const doneFailure = failureFor(done.status, doneBody);
  if (doneFailure) throw doneFailure;
  const { deviceId, sealed } = (doneBody ?? {}) as Record<string, unknown>;
  if (typeof deviceId !== "string" || !/^[0-9a-f]{32}$/.test(deviceId) || !isSealed(sealed))
    throw new PairError("server-error", "The server's pairing answer wasn't what ADE Desktop expects.");
  let key: Buffer;
  try {
    key = unsealDeviceKey({ sessionKey: finished.sessionKey, fingerprint, sealed });
  } catch {
    throw new PairError("server-error", "The device key from the server didn't open, so nothing was saved.");
  }
  return { deviceId, key: key.toString("base64url") };
}
