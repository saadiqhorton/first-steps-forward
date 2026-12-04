import { readFileSync } from "node:fs";
import os from "node:os";
import { json } from "./http.mjs";

const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

/**
 * `GET /api/hello`: the one public answer, so ADE Desktop can confirm that an address is ADE.
 * It names the machine, the version, whether pairing and TLS are on, (with TLS) the certificate
 * fingerprint and that it can be asked to stop, and nothing else: no projects, sessions or paths.
 * `pairing`: an ADE password is set. `tls`: this ADE also answers TLS on its port, and then
 * `fingerprint` (SHA-256 of the certificate, hex) says which certificate to expect.
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {{ pairing?: boolean, fingerprint?: string | null }} [status]
 */
export function serveHello(req, res, { pairing = false, fingerprint = null } = {}) {
  if (req.method !== "GET") {
    res.setHeader("allow", "GET");
    return json(res, 405, { error: "Use GET." });
  }
  res.setHeader("cache-control", "no-store");
  return json(res, 200, {
    ade: true,
    name: os.hostname(),
    version,
    pairing,
    tls: !!fingerprint,
    // POST /api/shutdown exists: ADE Desktop can stop this ADE without signalling its process.
    canShutdown: true,
    ...(fingerprint ? { fingerprint } : {}),
  });
}
