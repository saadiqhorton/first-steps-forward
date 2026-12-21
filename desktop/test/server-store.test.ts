import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LOCAL_ID, ServerStore, loadOrigin } from "../main/server-store.ts";
import { LOCAL_PORT_MAX, LOCAL_PORT_MIN, pickLocalPort } from "../main/ssh/ports.ts";
import type { ServerTransport } from "../shared/types.ts";

const dir = () => mkdtempSync(path.join(os.tmpdir(), "store-"));
const direct = (origin: string): ServerTransport => ({ kind: "direct", origin });
const ssh = (target: string, remotePort = 3100, localPort = 3200, sshPort = 22): ServerTransport => ({
  kind: "ssh",
  target,
  sshPort,
  remotePort,
  localPort,
});

test("saves servers as JSON with no secrets and reloads them", () => {
  const d = dir();
  try {
    let t = 0;
    const store = new ServerStore(d, { now: () => new Date(Date.UTC(2026, 11, 2, 10, 0, t++)) });
    const a = store.upsert({ name: "studio", transport: direct("http://studio:3100") });
    const b = store.upsert({ name: "box", transport: direct("https://box.ts.net") });
    store.touch(a.id);
    store.touch(b.id);
    const again = new ServerStore(d);
    assert.deepEqual(again.rail().map((s) => s.name), ["studio", "box"]);
    assert.equal(again.get(a.id)?.lastUsed, "2026-12-02T10:00:00.000Z");
    const raw = JSON.parse(readFileSync(again.file, "utf8"));
    assert.equal(raw.version, 2);
    assert.deepEqual(Object.keys(raw.servers[0]).sort(), ["id", "lastUsed", "name", "onRail", "order", "transport"]);
    assert.deepEqual(raw.servers[0].transport, { kind: "direct", origin: "http://studio:3100" });
    if (os.platform() !== "win32") assert.equal(statSync(again.file).mode & 0o777, 0o600);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("refuses anything but an origin, so a token can't be saved", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    assert.throws(() => store.upsert({ name: "x", transport: direct("http://x:3100/?token=abc") }));
    assert.throws(() => store.upsert({ name: "x", transport: direct("http://x:3100/path") }));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("one record per origin; This computer keeps its fixed id", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    const a = store.upsert({ name: "a", transport: direct("http://a:1") });
    assert.equal(store.upsert({ name: "again", transport: direct("http://a:1") }).id, a.id);
    const local = store.upsert({ id: LOCAL_ID, name: "This computer", transport: direct("http://127.0.0.1:3100") });
    assert.equal(local.id, LOCAL_ID);
    // The local port changed: same record, new origin.
    const moved = store.upsert({ id: LOCAL_ID, name: "This computer", transport: direct("http://127.0.0.1:4000") });
    assert.equal(loadOrigin(moved), "http://127.0.0.1:4000");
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
    const ids = ["a", "b", "c"].map((n) => store.upsert({ name: n, transport: direct(`http://${n}:1`) }).id);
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
        version: 2,
        servers: [
          { id: "ok-1", name: "ok", transport: direct("http://ok:1"), lastUsed: null, order: 0, onRail: true },
          { id: "BAD ID", name: "x", transport: direct("http://x:1"), lastUsed: null, order: 1, onRail: true },
          { id: "tok", name: "t", transport: direct("http://t:1/?token=1"), lastUsed: null, order: 2, onRail: true },
          { id: "dup", name: "dup", transport: direct("http://ok:1"), lastUsed: null, order: 3, onRail: true },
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
    const a = store.upsert({ name: "studio", transport: direct("http://studio:3100") });
    const b = store.upsert({ name: "other", transport: direct("https://other:3100") });
    assert.equal(store.setUrl(a.id, "https://studio:3100"), true);
    assert.equal(store.setUrl(a.id, "https://other:3100"), false); // taken by b
    assert.equal(store.setUrl(a.id, "ftp://x"), false);
    store.markPaired(a.id);
    const again = new ServerStore(d);
    assert.deepEqual(again.get(a.id)?.transport, direct("https://studio:3100"));
    assert.equal(again.get(a.id)?.viaPairing, true);
    assert.equal(again.get(b.id)?.viaPairing, undefined);
    assert.ok(!JSON.stringify(JSON.parse(readFileSync(again.file, "utf8"))).includes("key"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("a version 1 file (url string) migrates before the filter, keeping every field", () => {
  const d = dir();
  try {
    const v1 = {
      version: 1,
      servers: [
        { id: "studio", name: "studio", url: "http://studio:3100", lastUsed: "2026-12-01T00:00:00.000Z", order: 2, onRail: true, version: "0.2.1" },
        { id: "box", name: "box", url: "https://box.ts.net", lastUsed: null, order: 0, onRail: false, viaPairing: true },
        { id: "bad", name: "bad", url: "ftp://nope", lastUsed: null, order: 1, onRail: true },
        { id: "twin", name: "twin", url: "https://box.ts.net", lastUsed: null, order: 3, onRail: true },
      ],
    };
    const original = `${JSON.stringify(v1, null, 2)}\n`;
    writeFileSync(path.join(d, "servers.json"), original);
    const store = new ServerStore(d);
    assert.deepEqual(
      store.list().map((s) => [s.id, s.transport]),
      [
        ["studio", direct("http://studio:3100")],
        ["box", direct("https://box.ts.net")],
      ],
    );
    const studio = store.get("studio");
    assert.equal(studio?.version, "0.2.1");
    assert.equal(studio?.order, 2);
    assert.equal(studio?.onRail, true);
    assert.equal(studio?.lastUsed, "2026-12-01T00:00:00.000Z");
    assert.equal(store.get("box")?.viaPairing, true);
    // Loading writes nothing: the file stays version 1 and no backup exists yet.
    assert.equal(readFileSync(path.join(d, "servers.json"), "utf8"), original);
    assert.equal(existsSync(path.join(d, "servers.json.v1.bak")), false);
    // The first save writes the backup of the exact v1 text, then the v2 file.
    store.setOnRail("box", true);
    assert.equal(readFileSync(path.join(d, "servers.json.v1.bak"), "utf8"), original);
    assert.equal(JSON.parse(readFileSync(path.join(d, "servers.json"), "utf8")).version, 2);
    // The backup is written once: a later save does not replace it.
    writeFileSync(path.join(d, "servers.json.v1.bak"), "KEPT");
    store.setOnRail("studio", false);
    assert.equal(readFileSync(path.join(d, "servers.json.v1.bak"), "utf8"), "KEPT");
    assert.deepEqual(new ServerStore(d).list().map((s) => s.id).sort(), ["box", "studio"]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("ssh entries round-trip; a second record with the same target and remote port is dropped", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    const box = store.upsert({ name: "box", transport: ssh("me@box", 3100, 3201) });
    store.touch(box.id);
    // Same target on another remote port is another server.
    store.upsert({ name: "box 2", transport: ssh("me@box", 3101, 3202) });
    const again = new ServerStore(d);
    assert.deepEqual(again.get(box.id)?.transport, ssh("me@box", 3100, 3201));
    assert.equal(again.list().length, 2);
    assert.equal(loadOrigin(box), "http://127.0.0.1:3201");
    writeFileSync(
      path.join(d, "servers.json"),
      JSON.stringify({
        version: 2,
        servers: [
          { id: "s1", name: "first", transport: ssh("me@box", 3100, 3200), lastUsed: null, order: 0, onRail: true },
          { id: "s2", name: "same key", transport: ssh("me@box", 3100, 3300), lastUsed: null, order: 1, onRail: true },
        ],
      }),
    );
    assert.deepEqual(new ServerStore(d).list().map((s) => s.id), ["s1"]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("an ssh entry saved before sshPort existed reads as port 22; a port 2222 entry is another server with the same target", () => {
  const d = dir();
  try {
    writeFileSync(
      path.join(d, "servers.json"),
      JSON.stringify({
        version: 2,
        servers: [
          { id: "old", name: "old", transport: { kind: "ssh", target: "me@box", remotePort: 3100, localPort: 3200 }, lastUsed: null, order: 0, onRail: true },
          { id: "new", name: "new", transport: { kind: "ssh", target: "me@box", sshPort: 2222, remotePort: 3100, localPort: 3201 }, lastUsed: null, order: 1, onRail: true },
        ],
      }),
    );
    const store = new ServerStore(d);
    assert.deepEqual(store.list().map((s) => s.id), ["old", "new"]);
    assert.deepEqual(store.get("old")?.transport, ssh("me@box", 3100, 3200, 22), "a missing sshPort reads as 22");
    const newer = store.get("new")?.transport;
    assert.ok(newer?.kind === "ssh");
    assert.equal(newer.sshPort, 2222);
    store.upsert({ name: "again", transport: ssh("me@box", 3100, 3300, 22) });
    assert.equal(new ServerStore(d).list().length, 2, "the same target on port 22 is the old entry, not a third");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("an SSH config target keeps the config-port marker across reloads and dedupes separately", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    const configured = store.upsert({ name: "studio", transport: { kind: "ssh", target: "studio", sshPort: 22, useSshConfig: true, remotePort: 3100, localPort: 3200 } });
    const explicit = store.upsert({ name: "studio on 22", transport: ssh("studio", 3100, 3201, 22) });
    const again = new ServerStore(d);
    const configTransport = again.get(configured.id)?.transport;
    assert.ok(configTransport?.kind === "ssh");
    assert.equal(configTransport.useSshConfig, true);
    assert.notEqual(configured.id, explicit.id, "a config-selected endpoint and explicit port 22 remain distinct");
    assert.equal(again.list().length, 2);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("invalid ssh transports are dropped on load, and upsert refuses them", () => {
  const d = dir();
  try {
    writeFileSync(
      path.join(d, "servers.json"),
      JSON.stringify({
        version: 2,
        servers: [
          { id: "dash", name: "a", transport: ssh("-oProxyCommand=x"), lastUsed: null, order: 0, onRail: true },
          { id: "space", name: "b", transport: ssh("a b"), lastUsed: null, order: 1, onRail: true },
          { id: "port", name: "c", transport: { kind: "ssh", target: "box", remotePort: 70000, localPort: 3200 }, lastUsed: null, order: 2, onRail: true },
          { id: "kind", name: "d", transport: { kind: "tunnel", target: "box" }, lastUsed: null, order: 3, onRail: true },
          { id: "ok", name: "e", transport: ssh("box"), lastUsed: null, order: 4, onRail: true },
          { id: "sshport", name: "f", transport: { kind: "ssh", target: "box", sshPort: 0, remotePort: 3100, localPort: 3200 }, lastUsed: null, order: 5, onRail: true },
        ],
      }),
    );
    assert.deepEqual(new ServerStore(d).list().map((s) => s.id), ["ok"]);
    const store = new ServerStore(d);
    assert.throws(() => store.upsert({ name: "x", transport: ssh("-oProxyCommand=x") }));
    assert.throws(() => store.upsert({ name: "x", transport: ssh("box", 0, 3200) }));
    assert.throws(() => store.upsert({ name: "x", transport: ssh("box", 3100, 3200, 65536) }));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("removing an ssh entry frees its local port: nothing saves it, so the port picker hands it out again", () => {
  const d = dir();
  try {
    const store = new ServerStore(d);
    const box = store.upsert({ name: "box", transport: ssh("me@box", 3100, 3250) });
    // Only 3250 is free on this machine; every other port in the range is held by something else.
    const held = new Set(Array.from({ length: LOCAL_PORT_MAX - LOCAL_PORT_MIN + 1 }, (_, i) => LOCAL_PORT_MIN + i).filter((p) => p !== 3250));
    const probe = { isFree: (port: number) => !held.has(port), isOwnTunnel: () => false };
    assert.deepEqual(pickLocalPort(3250, probe), { port: 3250, changed: false }, "while saved, the entry keeps its port");

    store.remove(box.id);
    assert.equal(store.get(box.id), undefined);
    assert.equal(store.list().some((s) => s.transport.kind === "ssh" && s.transport.localPort === 3250), false, "no saved entry holds 3250");
    assert.deepEqual(pickLocalPort(null, probe), { port: 3250, changed: true }, "the freed port is handed to the next ssh server");
    // The removal is saved: a reload keeps it gone.
    assert.equal(new ServerStore(d).get(box.id), undefined);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("a file from a newer version is moved aside untouched and never overwritten", () => {
  const d = dir();
  try {
    const future = JSON.stringify({ version: 3, servers: [{ id: "x", somethingNew: true }] });
    writeFileSync(path.join(d, "servers.json"), future);
    const store = new ServerStore(d);
    assert.deepEqual(store.list(), []);
    assert.equal(readFileSync(path.join(d, "servers.json.v3-unreadable"), "utf8"), future);
    assert.equal(existsSync(path.join(d, "servers.json")), false);
    // A new save writes a fresh v2 file and leaves the newer one alone.
    store.upsert({ name: "studio", transport: direct("http://studio:3100") });
    assert.equal(JSON.parse(readFileSync(path.join(d, "servers.json"), "utf8")).version, 2);
    assert.equal(readFileSync(path.join(d, "servers.json.v3-unreadable"), "utf8"), future);
    // Another newer file while that name is taken: the earlier one is kept too.
    writeFileSync(path.join(d, "servers.json"), JSON.stringify({ version: 3, servers: [] }));
    new ServerStore(d);
    assert.equal(readFileSync(path.join(d, "servers.json.v3-unreadable"), "utf8"), future);
    assert.ok(readdirSync(d).some((f) => f.startsWith("servers.json.v3-unreadable-")));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
