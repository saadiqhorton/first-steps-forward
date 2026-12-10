// ADR 0006 end to end: a real ADE server with TLS and plain HTTP on one port, the real OPAQUE
// library on both sides, and real TLS connections. Peers here connect from 127.0.0.1, so a
// "remote" peer is one whose Host header names another machine (isLoopbackPeer needs both).
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { WebSocket } from "ws";
import { handleStreamErrors } from "./peer-gone-errors.mjs";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-pairtls-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.env.USERPROFILE = home;
// Exposed mode, as under `ade --remote`.
process.env.ADE_HOST = "0.0.0.0";
process.env.ADE_TOKEN = "tls-test-token";
// The update API judges this folder, never the real checkout (a plain folder: no git, no npm install).
const adeRoot = path.join(home, "ade-root");
mkdirSync(adeRoot, { recursive: true });
writeFileSync(path.join(adeRoot, "package.json"), '{"version":"0.0.1"}');
process.env.ADE_STOCK_ROOT = adeRoot;
const TOKEN = "tls-test-token";
const dataDir = path.join(home, ".ade");
const staticDir = path.join(home, "client");
mkdirSync(staticDir, { recursive: true });
writeFileSync(path.join(staticDir, "_shell.html"), "<!DOCTYPE html><title>shell</title>");

const { startAdeServer } = await import("./server.mjs");
const { ensureCertificate, certFingerprintSha256 } = await import("./tls-cert.mjs");
const { setPassword } = await import("./pairing.mjs");
const { finishLogin, fingerprintOfDer, startLogin, unseal } =
  await import("./pairing-client.test-helper.mjs");

const PASSWORD = "an ADE password for tests";
let server = await startAdeServer({ host: "127.0.0.1", port: 0, staticDir, tls: true });
const port = () => /** @type {import("node:net").AddressInfo} */ (server.address()).port;
const REMOTE = () => `ade.lan:${port()}`;
const realFingerprint = certFingerprintSha256((await ensureCertificate(dataDir)).cert);
await setPassword({ dataDir, password: PASSWORD, fingerprint: realFingerprint });
test.after(() => {
  server.closeAllConnections();
  server.close();
});

/**
 * One request. `secure` picks TLS or plain HTTP on the same port; `host` is the Host header.
 * @returns {Promise<{ status: number, headers: any, json: any, text: string, fingerprint?: string }>}
 */
function call({
  secure = false,
  method = "GET",
  path: target,
  headers = {},
  body,
  host = REMOTE(),
  toPort = port(),
}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = (secure ? https : http).request(
      {
        host: "127.0.0.1",
        port: toPort,
        path: target,
        method,
        agent: false,
        rejectUnauthorized: false,
        headers: {
          host,
          ...(payload
            ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }
            : {}),
          ...headers,
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {}
          const cert = secure ? /** @type {any} */ (res.socket).getPeerCertificate() : null;
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            json: parsed,
            text,
            fingerprint: cert?.raw ? fingerprintOfDer(cert.raw) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

/** ADE Desktop's pairing, against `toPort` (the real server, or a proxy in front of it). */
async function pair({ password = PASSWORD, name = "Test laptop", toPort = port(), host } = {}) {
  const client = startLogin(password);
  const start = await call({
    secure: true,
    method: "POST",
    path: "/api/pair/start",
    body: { deviceName: name, startLoginRequest: client.startLoginRequest },
    toPort,
    host,
  });
  if (start.status !== 200) return { start };
  // The fingerprint comes from the certificate this connection actually presented.
  const fingerprint = /** @type {string} */ (start.fingerprint);
  const done = finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: start.json.loginResponse,
    password,
    fingerprint,
  });
  if (!done) return { start, refused: true, fingerprint };
  const finish = await call({
    secure: true,
    method: "POST",
    path: "/api/pair/finish",
    body: { loginId: start.json.loginId, finishLoginRequest: done.finishLoginRequest },
    toPort,
    host,
  });
  if (finish.status !== 200) return { start, finish, fingerprint };
  const key = unseal({ sessionKey: done.sessionKey, fingerprint, sealed: finish.json.sealed });
  return {
    start,
    finish,
    fingerprint,
    deviceId: finish.json.deviceId,
    key,
    credential: `${finish.json.deviceId}.${key.toString("base64url")}`,
  };
}

const tokenHeaders = { authorization: `Bearer ${TOKEN}` };
const devicesOnDisk = () =>
  JSON.parse(readFileSync(path.join(dataDir, "devices.json"), "utf8")).devices;
// Sentinels: a route that does not exist answers 404 only to a peer the guard admitted.
const NORMAL = "/api/no-such-route";
const TOOLS = "/api/skills/no-such-project";
const DEVICES = "/api/devices";

let a;
let b;

test("pairing round trip over TLS on the same port yields a key that opens host tools", async () => {
  a = await pair({ name: "Laptop A" });
  assert.ok(a.credential, JSON.stringify(a.finish?.json ?? a.start?.json));
  assert.equal(a.fingerprint, realFingerprint, "the client sees the certificate the server holds");
  assert.deepEqual(Object.keys(a.finish.json).sort(), ["deviceId", "sealed"]);
  // Before pairing a remote token-only peer is refused host tools; the device is not.
  assert.equal((await call({ secure: true, path: TOOLS, headers: tokenHeaders })).status, 403);
  const open = await call({
    secure: true,
    path: TOOLS,
    headers: { cookie: `ade_device=${a.credential}` },
  });
  assert.equal(open.status, 404, "admitted: the project does not exist");
  assert.equal(open.json.error, "Select an existing project first.");
  const viaHeader = await call({
    secure: true,
    path: TOOLS,
    headers: { "x-ade-device": a.credential },
  });
  assert.equal(viaHeader.status, 404);
  // Only the hash is on disk.
  const [stored] = devicesOnDisk();
  assert.equal(stored.id, a.deviceId);
  assert.equal(stored.name, "Laptop A");
  assert.equal(JSON.stringify(stored).includes(a.key.toString("base64url")), false);
  assert.equal(statSync(path.join(dataDir, "devices.json")).mode & 0o777, 0o600);
  assert.equal(statSync(path.join(dataDir, "pairing.json")).mode & 0o777, 0o600);
  assert.equal(statSync(path.join(dataDir, "tls")).mode & 0o777, 0o700);
  assert.equal(statSync(path.join(dataDir, "tls", "key.pem")).mode & 0o777, 0o600);
  b = await pair({ name: "Phone B" });
  assert.ok(b.credential);
  assert.notEqual(a.deviceId, b.deviceId);
});

test("/api/hello reports TLS and the fingerprint in TLS mode, on both protocols", async () => {
  for (const secure of [false, true]) {
    const res = await call({ secure, path: "/api/hello" });
    assert.equal(res.status, 200);
    assert.equal(res.json.ade, true);
    assert.equal(res.json.pairing, true);
    assert.equal(res.json.tls, true);
    assert.equal(res.json.fingerprint, realFingerprint);
    assert.deepEqual(Object.keys(res.json).sort(), [
      "ade",
      "canShutdown",
      "fingerprint",
      "name",
      "pairing",
      "tls",
      "version",
    ]);
  }
});

test("guard matrix: loopback, token only, device over TLS, device over HTTP, wrong key", async () => {
  const cookie = { cookie: `ade_device=${a.credential}` };
  const loopHost = `127.0.0.1:${port()}`;
  const wrongKey = `${a.deviceId}.${Buffer.alloc(32, 1).toString("base64url")}`;
  /** [label, request, expected status for normal, tools, devices] */
  const matrix = [
    ["loopback over HTTP", { host: loopHost }, [404, 404, 200]],
    ["loopback over TLS", { host: loopHost, secure: true }, [404, 404, 200]],
    ["token only over HTTP", { headers: tokenHeaders }, [404, 403, 403]],
    ["token only over TLS", { headers: tokenHeaders, secure: true }, [404, 403, 403]],
    ["no credentials over HTTP", {}, [401, 401, 401]],
    ["no credentials over TLS", { secure: true }, [401, 401, 401]],
    ["device over TLS (cookie)", { headers: cookie, secure: true }, [404, 404, 200]],
    [
      "device over TLS (header)",
      { headers: { "x-ade-device": a.credential }, secure: true },
      [404, 404, 200],
    ],
    ["device over HTTP", { headers: cookie }, [401, 401, 401]],
    [
      "device over HTTP with the token",
      { headers: { ...cookie, ...tokenHeaders } },
      [404, 403, 403],
    ],
    [
      "device over HTTP behind a proxy",
      { headers: { ...cookie, "x-forwarded-proto": "https" } },
      [401, 401, 401],
    ],
    [
      "device and token over HTTP behind a proxy",
      { headers: { ...cookie, ...tokenHeaders, "x-forwarded-proto": "https" } },
      [404, 403, 403],
    ],
    [
      "wrong device key over TLS",
      { headers: { cookie: `ade_device=${wrongKey}` }, secure: true },
      [401, 401, 401],
    ],
    [
      "device over TLS from a foreign Origin",
      { headers: { ...cookie, origin: "https://evil.example" }, secure: true },
      [401, 401, 401],
    ],
    [
      "device over TLS, Origin on http",
      { headers: { ...cookie, origin: `http://${REMOTE()}` }, secure: true },
      [401, 401, 401],
    ],
    [
      "device over TLS, Origin of this https authority",
      { headers: { ...cookie, origin: `https://${REMOTE()}` }, secure: true },
      [404, 404, 200],
    ],
  ];
  for (const [label, request, expected] of matrix) {
    const got = [];
    for (const target of [NORMAL, TOOLS, DEVICES])
      got.push((await call({ ...request, path: target })).status);
    assert.deepEqual(got, expected, label);
  }
});

test("/api/update is a host tool: token alone 403, loopback and a device over TLS are admitted", async () => {
  const cookie = { cookie: `ade_device=${a.credential}` };
  const loopHost = `127.0.0.1:${port()}`;
  // ADE_STOCK_ROOT is a plain folder, so an admitted peer is told it can't update (409) and
  // nothing asks the npm registry or git.
  const matrix = [
    ["loopback", { host: loopHost }, 200, 409],
    ["device over TLS", { headers: cookie, secure: true }, 200, 409],
    ["token only over TLS", { headers: tokenHeaders, secure: true }, 403, 403],
    ["token only over HTTP", { headers: tokenHeaders }, 403, 403],
    ["device over HTTP", { headers: cookie }, 401, 401],
    ["nothing", {}, 401, 401],
  ];
  for (const [label, request, read, write] of matrix) {
    const got = await call({ ...request, path: "/api/update" });
    assert.equal(got.status, read, `${label}: GET`);
    const start = await call({ ...request, method: "POST", path: "/api/update/start" });
    assert.equal(start.status, write, `${label}: POST start`);
    if (read === 200) {
      assert.equal(got.json.kind, "unknown");
      assert.equal(got.json.canUpdate, false);
      assert.match(start.json.error, /can't tell how it was installed/);
    }
  }
});

test("the devices list marks the requesting device, and removal is refused to a token alone", async () => {
  const list = await call({
    secure: true,
    path: DEVICES,
    headers: { cookie: `ade_device=${a.credential}` },
  });
  assert.deepEqual(
    list.json.devices.map((d) => [d.name, d.current]),
    [
      ["Laptop A", true],
      ["Phone B", false],
    ],
  );
  for (const device of list.json.devices)
    assert.deepEqual(Object.keys(device).sort(), [
      "createdAt",
      "current",
      "id",
      "lastSeenAt",
      "name",
    ]);
  const fromLoopback = await call({ host: `127.0.0.1:${port()}`, path: DEVICES });
  assert.equal(
    fromLoopback.json.devices.every((d) => d.current === false),
    true,
  );
  const denied = await call({
    method: "DELETE",
    path: `${DEVICES}/${b.deviceId}`,
    headers: tokenHeaders,
    secure: true,
  });
  assert.equal(denied.status, 403);
  assert.equal(devicesOnDisk().length, 2);
  assert.equal(
    (
      await call({
        method: "DELETE",
        path: `${DEVICES}/${"0".repeat(32)}`,
        host: `127.0.0.1:${port()}`,
      })
    ).status,
    404,
  );
});

test("a removed device is refused on its very next request", async () => {
  const bCookie = { cookie: `ade_device=${b.credential}` };
  assert.equal((await call({ secure: true, path: TOOLS, headers: bCookie })).status, 404);
  // A removes B from its own paired session.
  const gone = await call({
    method: "DELETE",
    path: `${DEVICES}/${b.deviceId}`,
    headers: { cookie: `ade_device=${a.credential}` },
    secure: true,
  });
  assert.equal(gone.status, 204);
  assert.equal(gone.text, "");
  for (const target of [NORMAL, TOOLS, DEVICES])
    assert.equal(
      (await call({ secure: true, path: target, headers: bCookie })).status,
      401,
      target,
    );
  assert.deepEqual(
    devicesOnDisk().map((d) => d.id),
    [a.deviceId],
  );
});

test("a device credential on a plain socket grants nothing, even with the proxy header", async () => {
  const credentials = [{ cookie: `ade_device=${a.credential}` }, { "x-ade-device": a.credential }];
  for (const creds of credentials)
    for (const extra of [{}, { "x-forwarded-proto": "https" }]) {
      const withToken = { ...creds, ...extra, ...tokenHeaders };
      assert.equal((await call({ path: TOOLS, headers: withToken })).status, 403);
      assert.equal((await call({ path: DEVICES, headers: withToken })).status, 403);
      assert.equal(
        (await call({ method: "DELETE", path: `${DEVICES}/${a.deviceId}`, headers: withToken }))
          .status,
        403,
      );
      for (const target of [TOOLS, DEVICES])
        assert.equal((await call({ path: target, headers: { ...creds, ...extra } })).status, 401);
    }
  assert.equal(
    devicesOnDisk().some((d) => d.id === a.deviceId),
    true,
  );
});

test("removing a device ends its open SSE stream and WebSocket at once", async () => {
  const c = await pair({ name: "Revoked C" });
  assert.ok(c.credential);
  const cookie = `ade_device=${c.credential}`;
  const open = [];
  // An SSE stream over TLS.
  const sse = await new Promise((resolve, reject) => {
    const req = https.get(
      {
        host: "127.0.0.1",
        port: port(),
        path: "/api/events",
        agent: false,
        rejectUnauthorized: false,
        headers: { host: REMOTE(), cookie },
      },
      (res) => {
        assert.equal(res.statusCode, 200);
        res.once("data", () => resolve({ req, res }));
      },
    );
    req.on("error", reject);
  });
  handleStreamErrors(sse.res, {
    onError: (error) => {
      sse.res.destroy(error instanceof Error ? error : undefined);
    },
  });
  const sseClosed = new Promise((resolve) => sse.res.once("close", resolve));
  // A WebSocket: the stream server closes it for the bad token but waits for our reply, which
  // this raw client never sends, so the connection stays open until the device is removed.
  const raw = tls.connect({ host: "127.0.0.1", port: port(), rejectUnauthorized: false });
  await once(raw, "secureConnect");
  raw.write(
    `GET /preview-stream?token=nope&viewer=A HTTP/1.1\r\nHost: ${REMOTE()}\r\nOrigin: https://${REMOTE()}\r\nCookie: ${cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
  );
  let head = "";
  raw.on("data", (chunk) => (head += chunk.toString("latin1")));
  handleStreamErrors(raw, {
    onError: (error) => {
      raw.destroy(error instanceof Error ? error : undefined);
    },
  });
  const wsClosed = new Promise((resolve) => raw.once("close", resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.match(head, /^HTTP\/1\.1 101/);
  assert.equal(raw.destroyed, false, "the socket is still open before removal");
  open.push(sse.res);
  // The device removes itself: its own answer must still arrive.
  const removed = await call({
    secure: true,
    method: "DELETE",
    path: `${DEVICES}/${c.deviceId}`,
    headers: { cookie },
  });
  assert.equal(removed.status, 204);
  await Promise.race([
    Promise.all([sseClosed, wsClosed]),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("connections stayed open")), 3000),
    ),
  ]);
  assert.equal(raw.destroyed, true);
});

test("plain HTTP: pairing is refused and a device credential grants nothing", async () => {
  for (const step of ["start", "finish"]) {
    const res = await call({
      method: "POST",
      path: `/api/pair/${step}`,
      body: { deviceName: "x", startLoginRequest: "y", loginId: "z", finishLoginRequest: "w" },
    });
    assert.deepEqual(
      [res.status, res.json],
      [400, { error: "Pairing needs the encrypted connection." }],
    );
  }
  const res = await call({ path: DEVICES, headers: { cookie: `ade_device=${a.credential}` } });
  assert.equal(res.status, 401);
  assert.equal(res.json.authRequired, true);
});

test("an SSE stream and a WebSocket upgrade work over HTTP and over TLS on the same port", async () => {
  for (const secure of [false, true]) {
    const label = secure ? "TLS" : "HTTP";
    const origin = `${secure ? "https" : "http"}://127.0.0.1:${port()}`;
    // SSE from this machine.
    const chunk = await new Promise((resolve, reject) => {
      const req = (secure ? https : http).get(
        {
          host: "127.0.0.1",
          port: port(),
          path: "/api/events",
          agent: false,
          rejectUnauthorized: false,
        },
        (res) => {
          assert.equal(res.statusCode, 200, label);
          assert.match(String(res.headers["content-type"]), /text\/event-stream/);
          res.once("data", (data) => {
            req.destroy();
            resolve(String(data));
          });
        },
      );
      req.on("error", reject);
    });
    assert.match(chunk, /event: ready/, label);
    // WebSocket upgrade: the stream server itself answers a wrong token with close code 4401.
    const socket = new WebSocket(
      `${secure ? "wss" : "ws"}://127.0.0.1:${port()}/preview-stream?token=nope&viewer=A`,
      {
        headers: { Origin: origin },
        rejectUnauthorized: false,
      },
    );
    const [code] = await once(socket, "close");
    assert.equal(code, 4401, label);
  }
  // A paired device reaches the upgrade over TLS; over plain HTTP it is turned away.
  const viaDevice = new WebSocket(`wss://127.0.0.1:${port()}/preview-stream?token=nope&viewer=A`, {
    headers: {
      Host: REMOTE(),
      Origin: `https://${REMOTE()}`,
      Cookie: `ade_device=${a.credential}`,
    },
    rejectUnauthorized: false,
  });
  assert.equal((await once(viaDevice, "close"))[0], 4401);
  const overHttp = new WebSocket(`ws://127.0.0.1:${port()}/preview-stream?token=nope&viewer=A`, {
    headers: { Host: REMOTE(), Origin: `http://${REMOTE()}`, Cookie: `ade_device=${a.credential}` },
  });
  assert.match((await once(overHttp, "error"))[0].message, /403/);
});

test("the same port answers a connection that is neither HTTP nor TLS, and survives a stalled handshake", async () => {
  const garbage = await new Promise((resolve) => {
    const socket = net.connect(port(), "127.0.0.1", () =>
      socket.write("\x00\x01 not http\r\n\r\n"),
    );
    let data = "";
    socket.on("data", (chunk) => (data += chunk));
    socket.on("close", () => resolve(data));
  });
  assert.match(garbage, /^HTTP\/1\.1 400/);
  // A TLS handshake that stalls does not wedge the listener either.
  const stalled = net.connect(port(), "127.0.0.1");
  stalled.write(Buffer.from([0x16, 0x03, 0x01]));
  stalled.destroy();
  assert.equal((await call({ path: "/api/hello" })).status, 200);
});

test("man-in-the-middle: a proxy with its own certificate cannot complete pairing", async () => {
  // The attacker terminates TLS with a certificate of its own and relays to the real ADE.
  const attackerDir = path.join(home, "attacker");
  const attacker = await ensureCertificate(attackerDir);
  const attackerFingerprint = certFingerprintSha256(attacker.cert);
  assert.notEqual(attackerFingerprint, realFingerprint);
  const relayed = new Set();
  const proxy = tls.createServer({ key: attacker.key, cert: attacker.cert }, (client) => {
    const upstream = tls.connect({ host: "127.0.0.1", port: port(), rejectUnauthorized: false });
    relayed.add(client).add(upstream);
    client.pipe(upstream).pipe(client);
    for (const socket of [client, upstream]) {
      handleStreamErrors(socket, {
        onError: (error) => {
          socket.destroy(error instanceof Error ? error : undefined);
        },
      });
    }
    client.on("close", () => upstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const before = devicesOnDisk().length;
  try {
    const proxyPort = /** @type {import("node:net").AddressInfo} */ (proxy.address()).port;
    const result = await pair({ toPort: proxyPort, host: REMOTE() });
    assert.equal(
      result.fingerprint,
      attackerFingerprint,
      "the client sees the attacker's certificate",
    );
    assert.equal(result.start.status, 200, "the relay forwards the start unchanged");
    assert.equal(result.refused, true, "the client's finishLogin refuses: no proof was sent");
    assert.equal(result.credential, undefined);
    // The attacker cannot finish on the client's behalf either: a guessed finish is refused.
    const forged = await call({
      secure: true,
      method: "POST",
      path: "/api/pair/finish",
      body: { loginId: result.start.json.loginId, finishLoginRequest: "A".repeat(200) },
    });
    assert.deepEqual([forged.status, forged.json], [401, { error: "Wrong password." }]);
    assert.equal(devicesOnDisk().length, before, "no device was created");
    // And through the proxy, a client that trusts whatever fingerprint it is told is the one that loses:
    // pairing succeeds only when the identities match, which is why ADE Desktop uses the observed certificate.
  } finally {
    for (const socket of relayed) socket.destroy();
    proxy.close();
  }
});

test("replaying a finished login, or guessing at one, is refused with the same answer", async () => {
  const client = startLogin(PASSWORD);
  const start = await call({
    secure: true,
    method: "POST",
    path: "/api/pair/start",
    body: { deviceName: "Replay", startLoginRequest: client.startLoginRequest },
  });
  const done = finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: start.json.loginResponse,
    password: PASSWORD,
    fingerprint: realFingerprint,
  });
  const finish = () =>
    call({
      secure: true,
      method: "POST",
      path: "/api/pair/finish",
      body: { loginId: start.json.loginId, finishLoginRequest: done.finishLoginRequest },
    });
  const first = await finish();
  assert.equal(first.status, 200);
  const count = devicesOnDisk().length;
  const replay = await finish();
  assert.deepEqual([replay.status, replay.json], [401, { error: "Wrong password." }]);
  assert.equal(devicesOnDisk().length, count);
  // Remove the extra device so later checks see a known set.
  await call({
    method: "DELETE",
    path: `${DEVICES}/${first.json.deviceId}`,
    host: `127.0.0.1:${port()}`,
  });
});

test("the rate limit locks an address out with 429 and Retry-After (runs last: it locks 127.0.0.1)", async () => {
  const garbage = {
    deviceName: "x",
    startLoginRequest: startLogin("whatever one").startLoginRequest,
  };
  const statuses = [];
  let locked;
  for (let i = 0; i < 8 && !locked; i++) {
    const res = await call({
      secure: true,
      method: "POST",
      path: "/api/pair/start",
      body: garbage,
    });
    statuses.push(res.status);
    if (res.status === 429) locked = res;
  }
  assert.ok(locked, `statuses: ${statuses}`);
  assert.equal(typeof locked.json.retryAfter, "number");
  assert.ok(locked.json.retryAfter > 0 && locked.json.retryAfter <= 60);
  assert.equal(locked.headers["retry-after"], String(locked.json.retryAfter));
  assert.ok(statuses.length <= 6, "five attempts, then the lockout");
  // The lock covers finish as well, and the right password gets no further while it lasts.
  const client = startLogin(PASSWORD);
  const during = await call({
    secure: true,
    method: "POST",
    path: "/api/pair/start",
    body: { deviceName: "x", startLoginRequest: client.startLoginRequest },
  });
  assert.equal(during.status, 429);
  const finishDuring = await call({
    secure: true,
    method: "POST",
    path: "/api/pair/finish",
    body: { loginId: "a".repeat(32), finishLoginRequest: "x" },
  });
  assert.equal(finishDuring.status, 429);
  // Nothing in the responses carries the password or an OPAQUE message.
  assert.equal(JSON.stringify(during.json).includes(PASSWORD), false);
});

test("/api/hello without TLS: tls false, no fingerprint, pairing still reported", async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  server = await startAdeServer({ host: "127.0.0.1", port: 0, staticDir, tls: false });
  const res = await call({ path: "/api/hello" });
  assert.equal(res.json.tls, false);
  assert.equal("fingerprint" in res.json, false);
  assert.equal(res.json.pairing, true, "the pairing file is valid, whether or not TLS is on");
  // A loopback-only ADE is plain HTTP: a TLS handshake gets no answer.
  await assert.rejects(call({ secure: true, path: "/api/hello" }));
  assert.equal(existsSync(path.join(dataDir, "devices.json")), true);
});
