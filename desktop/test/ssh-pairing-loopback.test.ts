// Two Phase 1 fixes for ssh servers. (1) Pairing never rewrites an ssh server as a direct one: its id may
// be the prompt's, but the pairing saves a direct server beside it. (2) The loopback version refresh only
// looks at direct servers, so an ssh tunnel's local origin is never saved as a server.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { directLoopbackServers, LOCAL_ID, ServerStore, serverForPairing } from "../main/server-store.ts";

const dir = () => mkdtempSync(path.join(os.tmpdir(), "ssh-fix-"));

test("pairing an ssh server's id keeps the ssh record and saves a direct server beside it", () => {
  const root = dir();
  try {
    const store = new ServerStore(root);
    const ssh = store.upsert({ name: "box", transport: { kind: "ssh", target: "me@box", remotePort: 3300, localPort: 3201 } });
    const saved = serverForPairing(store, { serverId: ssh.id, name: "box", origin: "https://192.0.2.7:3300", version: "0.2.1" });
    assert.notEqual(saved.id, ssh.id, "the direct server is a new record");
    assert.deepEqual(saved.transport, { kind: "direct", origin: "https://192.0.2.7:3300" });
    assert.deepEqual(store.get(ssh.id)?.transport, { kind: "ssh", target: "me@box", remotePort: 3300, localPort: 3201 }, "the ssh record is unchanged");
    assert.equal(store.get(ssh.id)?.version, undefined, "the ssh record takes no version from the pairing");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pairing a direct server's id still updates that server in place", () => {
  const root = dir();
  try {
    const store = new ServerStore(root);
    const direct = store.upsert({ name: "studio", transport: { kind: "direct", origin: "http://192.0.2.8:3300" } });
    const saved = serverForPairing(store, { serverId: direct.id, name: "studio", origin: "https://192.0.2.8:3300" });
    assert.equal(saved.id, direct.id);
    assert.deepEqual(store.get(direct.id)?.transport, { kind: "direct", origin: "https://192.0.2.8:3300" });
    assert.equal(store.list().length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the loopback version refresh only considers direct servers: an ssh tunnel on loopback is never a candidate", () => {
  const root = dir();
  try {
    const store = new ServerStore(root);
    store.upsert({ id: LOCAL_ID, name: "This computer", transport: { kind: "direct", origin: "http://127.0.0.1:3399" } });
    store.upsert({ name: "other-port", transport: { kind: "direct", origin: "http://127.0.0.1:3350" } });
    store.upsert({ name: "box", transport: { kind: "ssh", target: "me@box", remotePort: 3300, localPort: 3201 } });
    store.upsert({ name: "lan", transport: { kind: "direct", origin: "http://192.0.2.9:3300" } });
    assert.deepEqual(
      directLoopbackServers(store.list()).map((s) => s.name),
      ["other-port"],
      "This computer, the ssh tunnel (loopback port 3201) and the LAN server are not candidates",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
