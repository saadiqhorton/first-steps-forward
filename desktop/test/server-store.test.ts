import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LOCAL_ID, ServerStore } from "../main/server-store.ts";

const dir = () => mkdtempSync(path.join(os.tmpdir(), "store-"));

test("saves servers as JSON with no secrets and reloads them", () => {
  const d = dir();
  try {
    let t = 0;
    const store = new ServerStore(d, { now: () => new Date(Date.UTC(2026, 11, 2, 10, 0, t++)) });
    const a = store.upsert({ name: "studio", url: "http://studio:3100" });
    const b = store.upsert({ name: "box", url: "https://box.ts.net" });
    store.touch(a.id);
    store.touch(b.id);
    const again = new ServerStore(d);
    assert.deepEqual(again.rail().map((s) => s.name), ["studio", "box"]);
    assert.equal(again.get(a.id)?.lastUsed, "2026-12-02T10:00:00.000Z");
    const raw = JSON.parse(readFileSync(again.file, "utf8"));
    assert.equal(raw.version, 1);
    assert.deepEqual(Object.keys(raw.servers[0]).sort(), ["id", "lastUsed", "name", "onRail", "order", "url"]);
    if (os.platform() !== "win32") assert.equal(statSync(again.file).mode & 0o777, 0o600);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("refuses anything but an origin, so a token can't be saved", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    assert.throws(() => store.upsert({ name: "x", url: "http://x:3100/?token=abc" }));
    assert.throws(() => store.upsert({ name: "x", url: "http://x:3100/path" }));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("one record per origin; This computer keeps its fixed id", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    const a = store.upsert({ name: "a", url: "http://a:1" });
    assert.equal(store.upsert({ name: "again", url: "http://a:1" }).id, a.id);
    const local = store.upsert({ id: LOCAL_ID, name: "This computer", url: "http://127.0.0.1:3100" });
    assert.equal(local.id, LOCAL_ID);
    // The local port changed: same record, new origin.
    assert.equal(store.upsert({ id: LOCAL_ID, name: "This computer", url: "http://127.0.0.1:4000" }).url, "http://127.0.0.1:4000");
    assert.equal(store.list().length, 2);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("rail membership, order, removal and recent", () => {
  const d = dir();
  try {
    let t = 0;
    const store = new ServerStore(d, { now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, t++)) });
    const ids = ["a", "b", "c"].map((n) => store.upsert({ name: n, url: `http://${n}:1` }).id);
    ids.forEach((id) => store.touch(id));
    store.setOnRail(ids[0] as string, false);
    assert.deepEqual(store.rail().map((s) => s.name), ["b", "c"]);
    store.touch(ids[0] as string); // back on the rail, at the end
    assert.deepEqual(store.rail().map((s) => s.name), ["b", "c", "a"]);
    assert.deepEqual(store.recent().map((s) => s.name), ["a", "c", "b"]);
    assert.equal(store.remove(ids[1] as string), true);
    assert.equal(store.remove("nope"), false);
    assert.deepEqual(new ServerStore(d).list().map((s) => s.name).sort(), ["a", "c"]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("a corrupt file is set aside, bad records are dropped", () => {
  const d = dir();
  try {
    writeFileSync(path.join(d, "servers.json"), "{not json");
    assert.deepEqual(new ServerStore(d).list(), []);
    assert.ok(readdirSync(d).some((f) => f.startsWith("servers.json.corrupt-")));
    writeFileSync(
      path.join(d, "servers.json"),
      JSON.stringify({
        version: 1,
        servers: [
          { id: "ok-1", name: "ok", url: "http://ok:1", lastUsed: null, order: 0, onRail: true },
          { id: "BAD ID", name: "x", url: "http://x:1", lastUsed: null, order: 1, onRail: true },
          { id: "tok", name: "t", url: "http://t:1/?token=1", lastUsed: null, order: 2, onRail: true },
          { id: "dup", name: "dup", url: "http://ok:1", lastUsed: null, order: 3, onRail: true },
        ],
      }),
    );
    assert.deepEqual(new ServerStore(d).list().map((s) => s.id), ["ok-1"]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("a server moves to its https origin once paired, and remembers it was paired; two servers never share an origin", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    const a = store.upsert({ name: "studio", url: "http://studio:3100" });
    const b = store.upsert({ name: "other", url: "https://other:3100" });
    assert.equal(store.setUrl(a.id, "https://studio:3100"), true);
    assert.equal(store.setUrl(a.id, "https://other:3100"), false); // taken by b
    assert.equal(store.setUrl(a.id, "ftp://x"), false);
    store.markPaired(a.id);
    const again = new ServerStore(d);
    assert.equal(again.get(a.id)?.url, "https://studio:3100");
    assert.equal(again.get(a.id)?.viaPairing, true);
    assert.equal(again.get(b.id)?.viaPairing, undefined);
    assert.ok(!JSON.stringify(JSON.parse(readFileSync(again.file, "utf8"))).includes("key"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
