// The premise of the SSH tunnel: the tunnel forwards bytes, so the browser sends Host and Origin
// both as `127.0.0.1:<local port>`. The real local server must treat that as loopback (host tools
// reachable), and must refuse a proxy that rewrites Host while the Origin stays as the browser sent it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// A throwaway HOME before the local server is imported, so its workspace is this temp dir only.
const home = mkdtempSync(path.join(os.tmpdir(), "ssh-origin-"));
process.env["HOME"] = home;
process.env["USERPROFILE"] = home;

const staticDir = path.join(home, "client");
mkdirSync(staticDir, { recursive: true });
writeFileSync(path.join(staticDir, "_shell.html"), "<!DOCTYPE html><title>shell</title>");

const { startFsfServer } = await import("../../src/local/server.mjs");
const server = await startFsfServer({ host: "127.0.0.1", port: 0, staticDir });
const serverPort = (server.address() as AddressInfo).port;

// The tunnel stand-in: a plain TCP forwarder on an ephemeral port, carrying bytes to the server.
const tunnel = net.createServer((client) => {
  const upstream = net.connect(serverPort, "127.0.0.1");
  client.pipe(upstream);
  upstream.pipe(client);
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
});
await new Promise<void>((resolve) => tunnel.listen(0, "127.0.0.1", resolve));
const tunnelPort = (tunnel.address() as AddressInfo).port;

test.after(async () => {
  server.closeAllConnections();
  server.close();
  tunnel.close();
  rmSync(home, { recursive: true, force: true });
});

/** A raw GET that keeps the headers exactly as given (Host included). */
function get(port: number, pathname: string, headers: Record<string, string>) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("through a tunnel, Host and Origin both on the local port reach the host tools", async () => {
  const local = `127.0.0.1:${tunnelPort}`;
  const withOrigin = await get(tunnelPort, "/api/devices", { Host: local, Origin: `http://${local}` });
  assert.equal(withOrigin.status, 200, withOrigin.body);
  // A top-level navigation sends no Origin; it must pass the same way.
  const navigation = await get(tunnelPort, "/api/devices", { Host: local });
  assert.equal(navigation.status, 200, navigation.body);
});

test("a proxy that rewrites Host but keeps the browser's Origin is refused", async () => {
  const res = await get(tunnelPort, "/api/devices", {
    Host: `127.0.0.1:${serverPort}`,
    Origin: `http://127.0.0.1:${tunnelPort}`,
  });
  assert.equal(res.status, 403, res.body);
});

test("a request for another host name is refused even through the tunnel", async () => {
  const other = `studio.example:${tunnelPort}`;
  const res = await get(tunnelPort, "/api/devices", { Host: other, Origin: `http://${other}` });
  assert.equal(res.status, 403, res.body);
});
