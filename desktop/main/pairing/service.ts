// Everything the main process does with a paired server that is not a view: reading its
// certificate, pairing, asking whether a device key is still accepted, and removing a device.
// The network functions are injected so unit tests can run the real server code in process.
import os from "node:os";
import { displayOf } from "../../shared/address.ts";
import type { Credential } from "./credentials.ts";
import { credentialValue } from "./credentials.ts";
import { PairError, unreachableError } from "./errors.ts";
import { pairWithServer, type PairRequest } from "./flow.ts";
import {
  endpointOf,
  observeCertificate,
  pinnedRequest,
  PinMismatchError,
  type HttpResult,
  type ObservedCertificate,
} from "./tls.ts";

export type Observe = (origin: string) => Promise<ObservedCertificate>;
export type Request = (origin: string, cert: ObservedCertificate, init: { method: string; path: string; headers?: Record<string, string>; json?: unknown }) => Promise<HttpResult>;

export type PinCheck =
  | { kind: "ok"; cert: ObservedCertificate }
  | { kind: "changed"; cert: ObservedCertificate }
  | { kind: "unreachable"; error: unknown };

export type DeviceStatus = "valid" | "revoked" | "unknown";
export type RemoveResult = "removed" | "unreachable" | "changed" | "refused";

export class PairingService {
  readonly #observe: Observe;
  readonly #request: Request;
  readonly #deviceName: () => string;

  constructor({
    observe = (origin) => observeCertificate(endpointOf(origin)),
    request = (origin, cert, init) => pinnedRequest(origin, cert, init),
    deviceName = () => os.hostname(),
  }: { observe?: Observe; request?: Request; deviceName?: () => string } = {}) {
    this.#observe = observe;
    this.#request = request;
    this.#deviceName = deviceName;
  }

  /** The certificate on the TLS socket, which is the only fingerprint ever trusted. */
  observe(origin: string): Promise<ObservedCertificate> {
    return this.#observe(origin);
  }

  /** Is the server still presenting the certificate this credential pinned? */
  async verify(cred: Credential): Promise<PinCheck> {
    try {
      const cert = await this.#observe(cred.url);
      return cert.fingerprint === cred.fingerprint ? { kind: "ok", cert } : { kind: "changed", cert };
    } catch (error) {
      return { kind: "unreachable", error };
    }
  }

  /** Does the server still accept this device key? `unknown` when it can't be told (older ADE, errors). */
  async deviceStatus(cred: Credential, cert: ObservedCertificate): Promise<DeviceStatus> {
    try {
      const res = await this.#request(cred.url, cert, { method: "GET", path: "/api/devices", headers: { "x-ade-device": credentialValue(cred) } });
      if (res.status === 200) return "valid";
      // A removed device falls back to "not loopback, not paired": 403 here, 401 elsewhere.
      if (res.status === 401 || res.status === 403) return "revoked";
      return "unknown";
    } catch {
      return "unknown";
    }
  }

  /** Ask the server to remove this device, only if it still presents the pinned certificate. */
  async removeDevice(cred: Credential): Promise<RemoveResult> {
    const check = await this.verify(cred);
    if (check.kind === "unreachable") return "unreachable";
    if (check.kind === "changed") return "changed";
    try {
      const res = await this.#request(cred.url, check.cert, {
        method: "DELETE",
        path: `/api/devices/${encodeURIComponent(cred.deviceId)}`,
        headers: { "x-ade-device": credentialValue(cred) },
      });
      // 404: already gone. 401/403: the server no longer knows this key, which is the same outcome.
      if (res.status === 204 || res.status === 200 || res.status === 404 || res.status === 401 || res.status === 403) return "removed";
      return "refused";
    } catch (error) {
      return error instanceof PinMismatchError ? "changed" : "unreachable";
    }
  }

  /**
   * Run the login with the certificate the user was shown. Every request is pinned to it.
   * @throws PairError
   */
  async pair({ origin, cert, password, announced }: { origin: string; cert: ObservedCertificate; password: string; announced: string | null }): Promise<{ deviceId: string; key: string }> {
    const request: PairRequest = async (path, json) => {
      try {
        const res = await this.#request(origin, cert, { method: "POST", path, json });
        return { status: res.status, body: res.body, retryAfter: res.headers["retry-after"] };
      } catch (error) {
        if (error instanceof PinMismatchError)
          throw new PairError("mismatch", "This server's certificate changed while pairing. Nothing was paired.");
        throw unreachableError(displayOf(origin), error);
      }
    };
    return pairWithServer({ password, deviceName: this.#deviceName(), fingerprint: cert.fingerprint, announced, request });
  }
}
