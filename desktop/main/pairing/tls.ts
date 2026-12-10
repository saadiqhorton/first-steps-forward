// Talking to an ADE over TLS when its certificate is self-signed and known only by its
// fingerprint (ADR 0006).
//
//  - `observeCertificate` opens a bare TLS connection that accepts any certificate, only to
//    read the DER bytes the server presents. It sends no application data.
//  - `pinnedRequest` makes an HTTPS request that succeeds only when the server presents
//    exactly the observed certificate. The check is part of the TLS handshake (the observed
//    certificate is the only trust anchor), and `checkServerIdentity` re-checks the SHA-256
//    as a second line. A mismatch rejects with a `PinMismatchError`.
import https from "node:https";
import type { Duplex } from "node:stream";
import tls from "node:tls";
import { handleStreamErrors } from "../../../src/local/peer-gone-errors.mjs";
import { fingerprintOfDer } from "./fingerprint.ts";

export class PinMismatchError extends Error {
  constructor() {
    super("The server's certificate is not the one pinned.");
    this.name = "PinMismatchError";
  }
}

export type Endpoint = { hostname: string; port: number };

export function endpointOf(origin: string): Endpoint {
  const url = new URL(origin);
  return { hostname: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 443) };
}

/** The certificate (DER) and its fingerprint as seen on the TLS socket. Never trusts the hello. */
export type ObservedCertificate = { der: Buffer; fingerprint: string };

export function observeCertificate(
  { hostname, port }: Endpoint,
  { timeoutMs = 4000 }: { timeoutMs?: number } = {},
): Promise<ObservedCertificate> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: hostname,
      port,
      // An IP literal is not a valid SNI name; leave it unset then.
      ...(/^[\d.]+$|:/.test(hostname) ? {} : { servername: hostname }),
      // Deliberate: we only want to read the certificate, and send nothing. Whether to
      // trust it is decided by the OPAQUE login and by the pin afterwards.
      rejectUnauthorized: false,
      minVersion: "TLSv1.2",
    });
    const done = (fn: () => void) => {
      socket.removeAllListeners();
      // Peer-gone codes from destroy are expected; anything else stays visible.
      handleStreamErrors(socket, {
        onError: (error) => {
          console.error("TLS certificate observe teardown:", error);
        },
      });
      socket.destroy();
      fn();
    };
    socket.setTimeout(timeoutMs, () =>
      done(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }))),
    );
    socket.once("error", (error) => done(() => reject(error)));
    socket.once("secureConnect", () => {
      const raw = socket.getPeerCertificate(true)?.raw;
      if (!raw || !raw.length)
        return done(() => reject(new Error("The server presented no certificate.")));
      done(() => resolve({ der: Buffer.from(raw), fingerprint: fingerprintOfDer(raw) }));
    });
  });
}

export type HttpResult = { status: number; headers: Record<string, string>; body: string };

const MAX_BODY = 1024 * 1024;

/**
 * An https agent whose connections are handed to the request only after the server's
 * certificate has been checked to be exactly the pinned one. The check cannot rely on
 * Node's own verification: the certificate is self-signed, and Electron's BoringSSL does
 * not take a self-signed leaf as a trust anchor. So the socket is opened accepting any
 * certificate, and `createConnection` calls back with it only once the SHA-256 of the
 * certificate on that socket matches. Until then nothing can be written to it.
 */
class PinnedAgent extends https.Agent {
  readonly #fingerprint: string;
  mismatch = false;

  constructor(fingerprint: string) {
    super({ keepAlive: false, maxCachedSessions: 0 });
    this.#fingerprint = fingerprint;
  }

  // The callback form of createConnection is supported by http.Agent; its types don't say so.
  override createConnection(
    options: tls.ConnectionOptions,
    callback?: (error: Error | null, socket: Duplex) => void,
  ): Duplex | null | undefined {
    const socket = tls.connect({ ...options, rejectUnauthorized: false });
    const fail = (error: Error) => {
      socket.destroy();
      callback?.(error, socket);
    };
    socket.once("error", (error) => fail(error));
    socket.once("secureConnect", () => {
      const raw = socket.getPeerCertificate(true)?.raw;
      if (!raw || !raw.length || fingerprintOfDer(raw) !== this.#fingerprint) {
        this.mismatch = true;
        return fail(new PinMismatchError());
      }
      socket.removeAllListeners("error");
      callback?.(null, socket);
    });
    return undefined;
  }
}

/**
 * One HTTPS request that is sent only to a server presenting the certificate whose SHA-256
 * is `pin.fingerprint`. Everything runs in the main process; nothing here touches a renderer.
 */
export function pinnedRequest(
  origin: string,
  pin: { fingerprint: string },
  {
    method,
    path,
    headers = {},
    json,
    timeoutMs = 10_000,
  }: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    json?: unknown;
    timeoutMs?: number;
  },
): Promise<HttpResult> {
  const { hostname, port } = endpointOf(origin);
  const payload = json === undefined ? undefined : Buffer.from(JSON.stringify(json));
  const agent = new PinnedAgent(pin.fingerprint);
  return new Promise<HttpResult>((resolve, reject) => {
    const request = https.request(
      {
        host: hostname,
        port,
        method,
        path,
        headers: {
          accept: "application/json",
          ...(payload
            ? { "content-type": "application/json", "content-length": String(payload.length) }
            : {}),
          ...headers,
        },
        agent,
        minVersion: "TLSv1.2",
        ...(/^[\d.]+$|:/.test(hostname) ? {} : { servername: hostname }),
        timeout: timeoutMs,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY) {
            request.destroy(new Error("The response was too large."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: Object.fromEntries(
              Object.entries(response.headers).map(([k, v]) => [
                k,
                Array.isArray(v) ? v.join(", ") : (v ?? ""),
              ]),
            ),
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        response.on("error", reject);
      },
    );
    request.on("timeout", () =>
      request.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })),
    );
    request.on("error", (error) => reject(agent.mismatch ? new PinMismatchError() : error));
    request.end(payload);
  }).finally(() => agent.destroy());
}
