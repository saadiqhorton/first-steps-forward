import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { isFsfTitle, probeFsf, titleOf } from "../main/probe.ts";
import { deadPort, startFixture } from "./fixtures/fsf-fixture.ts";

test("an HTML page titled First Steps Forward is FSF (auth or not; the page is public)", async () => {
  for (const auth of [false, true]) {
    const fx = await startFixture({ name: "alpha", auth });
    try {
      const r = await probeFsf(fx.origin);
      assert.equal(r.kind, "fsf");
      assert.equal(r.kind === "fsf" && r.title, "alpha · First Steps Forward");
      assert.equal(r.kind === "fsf" && r.hello, null);
    } finally {
      await fx.close();
    }
  }
});

test("hello is tried first and carries name, version, pairing and tls", async () => {
  const fx = await startFixture({
    name: "alpha",
    hello: { name: "Alpha Mac", version: "0.2.0", pairing: true, tls: true },
  });
  try {
    const r = await probeFsf(fx.origin);
    assert.deepEqual(r, {
      kind: "fsf",
      title: "",
      hello: { name: "Alpha Mac", version: "0.2.0", pairing: true, tls: true },
    });
    assert.deepEqual(fx.hits, ["GET /api/hello"]); // the page was never fetched
  } finally {
    await fx.close();
  }
});

test("a server with no /api/hello (404 or 401) falls back to the page-title probe", async () => {
  for (const status of [404, 401]) {
    const server = http.createServer((req, res) => {
      if (req.url === "/api/hello") {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ authRequired: true }));
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<title>Project home · First Steps Forward</title>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const r = await probeFsf(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      assert.deepEqual(r, {
        kind: "fsf",
        title: "Project home · First Steps Forward",
        hello: null,
      });
    } finally {
      server.close();
    }
  }
});

test("a hello that isn't FSF's (ade not true, or not JSON) doesn't make it FSF", async () => {
  for (const body of [
    JSON.stringify({ fsf: false, name: "x" }),
    "<title>Router</title>",
    "{broken",
  ]) {
    const server = http.createServer((req, res) => {
      res.writeHead(200, {
        "content-type": req.url === "/api/hello" ? "application/json" : "text/html",
      });
      res.end(req.url === "/api/hello" ? body : "<title>Router</title>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const r = await probeFsf(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      assert.equal(r.kind, "not-fsf");
    } finally {
      server.close();
    }
  }
});

test("another app is not FSF", async () => {
  const fx = await startFixture({ title: "Vite + React" });
  try {
    const r = await probeFsf(fx.origin);
    assert.deepEqual(r, { kind: "not-fsf", status: 200, title: "Vite + React" });
  } finally {
    await fx.close();
  }
});

test("a 404 at / is not FSF", async () => {
  const server = http.createServer((_q, res) => {
    res.writeHead(404, { "content-type": "text/html" });
    res.end("<title>ADE</title>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await probeFsf(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    assert.equal(r.kind, "not-fsf");
    assert.equal(r.kind === "not-fsf" && r.status, 404);
  } finally {
    server.close();
  }
});

test("nothing listening is unreachable", async () => {
  const r = await probeFsf(`http://127.0.0.1:${await deadPort()}`);
  assert.equal(r.kind, "unreachable");
});

test("a server that never answers times out quickly", async () => {
  const server = http.createServer(() => {
    /* never respond */
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const started = Date.now();
    const r = await probeFsf(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
      timeoutMs: 300,
    });
    assert.deepEqual(r, { kind: "unreachable", reason: "timeout" });
    assert.ok(Date.now() - started < 2000);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("title parsing matches the product's own rule", () => {
  assert.equal(
    titleOf("<html><TITLE data-x> Project home —\n First Steps Forward </TITLE>"),
    "Project home — First Steps Forward",
  );
  assert.equal(isFsfTitle("Agents · First Steps Forward"), true);
  assert.equal(isFsfTitle("Agents — ADE"), false, "the old name is not this product any more");
  assert.equal(isFsfTitle("Vite App"), false);
  assert.equal(titleOf("no title"), "");
});
