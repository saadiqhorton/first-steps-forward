import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDeviceStore, deviceKeyHash } from "./devices.mjs";

const dir = mkdtempSync(path.join(os.tmpdir(), "ade-devices-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fresh = (options) => {
  const dataDir = path.join(dir, `d${n++}`);
  return { dataDir, store: createDeviceStore(dataDir, options) };
};
const credentialFor = (device, key) => `${device.id}.${key.toString("base64url")}`;

test("a device is stored as a hash, in a 0600 file, written atomically", () => {
  const { dataDir, store } = fresh();
  const key = randomBytes(32);
  const device = store.add({ name: "Laptop", keyHash: deviceKeyHash(key) });
  assert.match(device.id, /^[0-9a-f]{32}$/);
  const file = path.join(dataDir, "devices.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const text = readFileSync(file, "utf8");
  assert.equal(text.includes(key.toString("base64url")), false);
  assert.equal(text.includes(key.toString("hex")), false);
  assert.equal(JSON.parse(text).devices[0].keyHash, deviceKeyHash(key));
  assert.deepEqual(
    readdirSync(dataDir).filter((name) => name.endsWith(".tmp")),
    [],
  );
});

test("only the right id and key authenticate", () => {
  const { store } = fresh();
  const key = randomBytes(32);
  const device = store.add({ name: "A", keyHash: deviceKeyHash(key) });
  assert.equal(store.authenticate(credentialFor(device, key))?.id, device.id);
  const wrong = credentialFor(device, randomBytes(32));
  for (const bad of [
    wrong,
    credentialFor({ id: "0".repeat(32) }, key),
    `${device.id}.`,
    device.id,
    "",
    undefined,
    `${device.id}.${key.toString("base64url")}x`,
    `${"g".repeat(32)}.${key.toString("base64url")}`,
  ])
    assert.equal(store.authenticate(bad), null, String(bad));
});

test("removal takes effect on the next check, and another process's edits are noticed", () => {
  const { dataDir, store } = fresh();
  const key = randomBytes(32);
  const device = store.add({ name: "A", keyHash: deviceKeyHash(key) });
  const credential = credentialFor(device, key);
  assert.equal(store.remove(device.id), true);
  assert.equal(store.authenticate(credential), null);
  assert.equal(store.remove(device.id), false);
  const again = store.add({ name: "B", keyHash: deviceKeyHash(key) });
  assert.ok(store.authenticate(credentialFor(again, key)));
  rmSync(path.join(dataDir, "devices.json"));
  assert.equal(store.authenticate(credentialFor(again, key)), null, "deleting the file signs out");
  assert.deepEqual(store.list(), []);
});

test("a damaged file admits nobody", () => {
  const { dataDir, store } = fresh();
  const key = randomBytes(32);
  const device = store.add({ name: "A", keyHash: deviceKeyHash(key) });
  writeFileSync(path.join(dataDir, "devices.json"), "{not json");
  assert.equal(store.authenticate(credentialFor(device, key)), null);
});

test("lastSeenAt moves at most once a minute", () => {
  let clock = Date.parse("2026-12-03T10:00:00Z");
  const { dataDir, store } = fresh({ now: () => clock });
  const key = randomBytes(32);
  const device = store.add({ name: "A", keyHash: deviceKeyHash(key) });
  const credential = credentialFor(device, key);
  const seen = () =>
    JSON.parse(readFileSync(path.join(dataDir, "devices.json"), "utf8")).devices[0].lastSeenAt;
  clock += 30_000;
  store.authenticate(credential);
  assert.equal(seen(), "2026-12-03T10:00:00.000Z");
  clock += 31_000;
  store.authenticate(credential);
  assert.equal(seen(), "2026-12-03T10:01:01.000Z");
  clock += 10_000;
  store.authenticate(credential);
  assert.equal(seen(), "2026-12-03T10:01:01.000Z");
  assert.equal(statSync(path.join(dataDir, "devices.json")).mode & 0o777, 0o600);
});
