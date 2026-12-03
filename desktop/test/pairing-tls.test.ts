// Reading and pinning a self-signed certificate: the fingerprint comes from the TLS socket,
// a request goes only to the pinned certificate, and the partition's verify proc accepts
// exactly it for its host.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fingerprintOfPem, shortFingerprint } from "../main/pairing/fingerprint.ts";
import { denyCertificateError, pinVerifyProc } from "../main/pairing/pin.ts";
import { observeCertificate, pinnedRequest, PinMismatchError } from "../main/pairing/tls.ts";
import { ensureCertificate } from "../../src/local/tls-cert.mjs";

async function tlsServer() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tls-"));
  const made = (await ensureCertificate(dir)) as { key: string; cert: string; fingerprint: string };
  const hits: string[] = [];
  const server = https.createServer({ key: made.key, cert: made.cert }, (req, res) => {
    hits.push(`${req.method} ${req.url} ${req.headers["x-ade-device"] ?? ""}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    ...made,
    hits,
    port,
    origin: `https://127.0.0.1:${port}`,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("the observed fingerprint is the server's own, and equals the PEM fingerprint", async () => {
  const s = await tlsServer();
  try {
    const seen = await observeCertificate({ hostname: "127.0.0.1", port: s.port });
    assert.equal(seen.fingerprint, s.fingerprint);
    assert.equal(fingerprintOfPem(s.cert), s.fingerprint);
    assert.equal(seen.der.length > 100, true);
    assert.deepEqual(s.hits, []); // observing sends no request
  } finally {
    await s.close();
  }
});

test("a pinned request reaches the pinned certificate, and only that one", async () => {
  const a = await tlsServer();
  const b = await tlsServer();
  try {
    const cert = await observeCertificate({ hostname: "127.0.0.1", port: a.port });
    const ok = await pinnedRequest(a.origin, cert, { method: "GET", path: "/x", headers: { "x-ade-device": "id.key" } });
    assert.equal(ok.status, 200);
    assert.deepEqual(a.hits, ["GET /x id.key"]);
    // The same pin pointed at a different server (another certificate): refused, nothing delivered.
    await assert.rejects(() => pinnedRequest(b.origin, cert, { method: "GET", path: "/steal", headers: { "x-ade-device": "id.key" } }), PinMismatchError);
    assert.deepEqual(b.hits, []);
    // A wrong claimed fingerprint with the right certificate is refused too.
    await assert.rejects(() => pinnedRequest(a.origin, { fingerprint: "00".repeat(32) }, { method: "GET", path: "/y" }), PinMismatchError);
  } finally {
    await a.close();
    await b.close();
  }
});

test("observing a closed port rejects honestly", async () => {
  await assert.rejects(() => observeCertificate({ hostname: "127.0.0.1", port: 1 }, { timeoutMs: 1000 }), /ECONNREFUSED|timeout/);
});

test("the verify proc: accept the pinned certificate for its host, fail any other, leave other hosts to Chromium", async () => {
  const s = await tlsServer();
  try {
    let pin: string | null = s.fingerprint;
    const proc = pinVerifyProc("[::1]", () => pin);
    const run = (hostname: string, pem: string) => {
      let out: number | undefined;
      proc({ hostname, certificate: { data: pem } }, (v) => (out = v));
      return out;
    };
    assert.equal(run("::1", s.cert), 0);
    assert.equal(run("example.com", s.cert), -3); // other host: Chromium's default
    pin = "00".repeat(32);
    assert.equal(run("::1", s.cert), -2); // right host, wrong certificate
    pin = null;
    assert.equal(run("::1", s.cert), -2);
    pin = s.fingerprint;
    assert.equal(run("::1", "not a certificate"), -2);
  } finally {
    await s.close();
  }
});

test("certificate-error is always denied", () => {
  let prevented = false;
  let trusted: boolean | undefined;
  denyCertificateError({ preventDefault: () => (prevented = true) }, null, "https://x", "ERR", null, (v) => (trusted = v));
  assert.equal(prevented, true);
  assert.equal(trusted, false);
});

test("the short fingerprint is the first 8 groups of 4, like ADE's Devices section", () => {
  const hex = "0123456789abcdef".repeat(4);
  assert.equal(shortFingerprint(hex), "0123 4567 89ab cdef 0123 4567 89ab cdef …");
  assert.equal(shortFingerprint("abcd"), "abcd");
});
