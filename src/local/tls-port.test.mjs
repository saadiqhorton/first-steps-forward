import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ensureCertificate } from "./tls-cert.mjs";
import { createTlsPortServer } from "./tls-port.mjs";

const dir = mkdtempSync(path.join(os.tmpdir(), "ade-tlsport-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
const { key, cert } = await ensureCertificate(dir);

const listener = (req, res) => res.end(req.socket.encrypted ? "tls" : "plain");
const plain = http.createServer(listener);
const secure = https.createServer({ key, cert }, listener);
for (const server of [plain, secure])
  server.on("upgrade", (req, socket) => {
    socket.end(
      `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x-test\r\n\r\n${req.socket.encrypted ? "tls" : "plain"}`,
    );
  });
const server = createTlsPortServer({ http: plain, https: secure, peekTimeoutMs: 300 });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
test.after(() => {
  server.closeAllConnections();
  server.close();
});

const get = (mod, extra = {}) =>
  new Promise((resolve, reject) => {
    mod
      .get(
        { host: "127.0.0.1", port, agent: false, rejectUnauthorized: false, ...extra },
        (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => resolve(text));
        },
      )
      .on("error", reject);
  });

test("plain HTTP and TLS are routed by the first byte", async () => {
  assert.equal(await get(http), "plain");
  assert.equal(await get(https), "tls");
});

test("upgrades reach the handler on both servers", async () => {
  for (const [mod, expected] of [
    [http, "plain"],
    [https, "tls"],
  ]) {
    const req = mod.request({
      host: "127.0.0.1",
      port,
      agent: false,
      rejectUnauthorized: false,
      headers: { connection: "Upgrade", upgrade: "x-test" },
    });
    req.end();
    const [, socket, head] = await once(req, "upgrade");
    let data = String(head);
    socket.on("data", (chunk) => (data += chunk));
    await once(socket, "close");
    assert.equal(data, expected);
  }
});

test("a request whose first byte arrives alone is not corrupted", async () => {
  const body = await new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write("G");
      setTimeout(() => socket.write("ET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"), 50);
    });
    let data = "";
    socket.on("data", (chunk) => (data += chunk));
    socket.on("close", () => resolve(data));
  });
  assert.match(body, /^HTTP\/1\.1 200/);
  assert.match(body, /plain$/);
});

test("a connection that sends nothing is dropped after the peek timeout", async () => {
  const silent = net.connect(port, "127.0.0.1");
  const started = Date.now();
  await once(silent, "close");
  const waited = Date.now() - started;
  assert.ok(waited >= 250 && waited < 3000, `closed after ${waited} ms`);
});

test("closeAllConnections also drops connections still waiting for a first byte", async () => {
  const other = createTlsPortServer({ http: plain, https: secure, peekTimeoutMs: 60_000 });
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  const waiting = net.connect(
    /** @type {import("node:net").AddressInfo} */ (other.address()).port,
    "127.0.0.1",
  );
  await once(waiting, "connect");
  await new Promise((resolve) => setTimeout(resolve, 50));
  other.closeAllConnections();
  await once(waiting, "close");
  await new Promise((resolve) => other.close(resolve));
});
