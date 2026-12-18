import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// A throwaway HOME before fsf-local is imported, so no real ~/.fsf is read or written.
const home = mkdtempSync(path.join(os.tmpdir(), "fsf-hello-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
mkdirSync(path.join(home, ".fsf"), { mode: 0o700 });
process.env.HOME = home;
process.env.USERPROFILE = home;
// Exposed mode with a token: the case where a remote peer is refused.
process.env.FSF_HOST = "0.0.0.0";
process.env.FSF_TOKEN = "hello-test-token";
const { handle, start } = await import("./fsf-local.mjs");
const { callApi } = await import("./api-request.test-helper.mjs");
await start();

const version = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).version;
const lan = "192.168.1.50";
const get = (urlPath, extra = {}) =>
  callApi(handle, { url: `http://192.168.1.20:3100${urlPath}`, remoteAddress: lan, ...extra });

test("/api/hello returns exactly the discovery shape, with no token, from another machine", async () => {
  const res = await get("/api/hello");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.deepEqual(body, {
    fsf: true,
    name: os.hostname(),
    version,
    pairing: false,
    tls: false,
    canShutdown: true,
  });
  assert.equal("ade" in body, false, "the pre-rename ade field is gone, not aliased");
});

test("/api/hello is GET only", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const res = await get("/api/hello", { method, body: method === "POST" ? {} : undefined });
    assert.equal(res.status, 405, method);
  }
});

test("every other /api path is still refused to a peer without the token", async () => {
  for (const urlPath of ["/api/bootstrap", "/api/hello/extra", "/api/events", "/api/helloworld"]) {
    const res = await get(urlPath);
    assert.equal(res.status, 401, urlPath);
    assert.equal((await res.json()).authRequired, true);
  }
});
