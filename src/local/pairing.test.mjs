import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDeviceStore, deviceKeyHash } from "./devices.mjs";
import {
  createPairing,
  pairingFileExists,
  readPairing,
  removePairing,
  setPassword,
} from "./pairing.mjs";
import { finishLogin, startLogin, unseal } from "./pairing-client.test-helper.mjs";

const root = mkdtempSync(path.join(os.tmpdir(), "fsf-pairing-"));
process.once("exit", () => rmSync(root, { recursive: true, force: true }));
const FP = "ab".repeat(32);
const PASSWORD = "correct horse battery";
let n = 0;

/** A server with a password set and a controllable clock. */
async function setup({ fingerprint = FP } = {}) {
  const dataDir = path.join(root, `d${n++}`);
  const clock = { now: Date.parse("2026-12-03T10:00:00Z") };
  await setPassword({ dataDir, password: PASSWORD, fingerprint: FP, now: () => clock.now });
  const devices = createDeviceStore(dataDir, { now: () => clock.now });
  const pairing = createPairing({
    dataDir,
    devices,
    getFingerprint: () => fingerprint,
    now: () => clock.now,
  });
  return { dataDir, clock, devices, pairing };
}
const input = (extra = {}) => ({ address: "192.168.1.9", tls: true, ...extra });
const begin = async (pairing, { password = PASSWORD, address, deviceName = "Laptop" } = {}) => {
  const client = startLogin(password);
  const started = await pairing.start(
    input({
      ...(address ? { address } : {}),
      deviceName,
      startLoginRequest: client.startLoginRequest,
    }),
  );
  return { client, started };
};

test("setPassword writes the record at 0600, keeps serverSetup, and never stores the password", async () => {
  const { dataDir } = await setup();
  const file = path.join(dataDir, "pairing.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const first = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(first).sort(), [
    "certFingerprint",
    "createdAt",
    "registrationRecord",
    "serverSetup",
    "userIdentifier",
  ]);
  assert.equal(first.userIdentifier, "fsf");
  assert.equal(JSON.stringify(first).includes(PASSWORD), false);
  await setPassword({ dataDir, password: "another long password", fingerprint: FP });
  const second = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(second.serverSetup, first.serverSetup);
  assert.notEqual(second.registrationRecord, first.registrationRecord);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  await assert.rejects(setPassword({ dataDir, password: "short", fingerprint: FP }), /at least 8/);
  assert.equal(removePairing(dataDir), true);
  assert.equal(readPairing(dataDir), null);
  assert.equal(removePairing(dataDir), false);
});

test("a full login seals a device key that only the right session key and fingerprint open", async () => {
  const { pairing, devices } = await setup();
  const { client, started } = await begin(pairing);
  assert.equal(started.status, 200);
  assert.match(started.body.loginId, /^[0-9a-f]{32}$/);
  const done = finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
  });
  assert.ok(done);
  const finished = await pairing.finish(
    input({ loginId: started.body.loginId, finishLoginRequest: done.finishLoginRequest }),
  );
  assert.equal(finished.status, 200);
  assert.deepEqual(Object.keys(finished.body).sort(), ["deviceId", "sealed"]);
  const key = unseal({
    sessionKey: done.sessionKey,
    fingerprint: FP,
    sealed: finished.body.sealed,
  });
  assert.equal(key.length, 32);
  const [device] = devices.list();
  assert.equal(device.id, finished.body.deviceId);
  assert.equal(device.name, "Laptop");
  assert.equal(device.keyHash, deviceKeyHash(key));
  assert.throws(() =>
    unseal({
      sessionKey: done.sessionKey,
      fingerprint: "cd".repeat(32),
      sealed: finished.body.sealed,
    }),
  );
});

test("a client that saw another certificate cannot finish the login", async () => {
  const { pairing, devices } = await setup();
  const { client, started } = await begin(pairing);
  const done = finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: started.body.loginResponse,
    password: PASSWORD,
    fingerprint: "cd".repeat(32),
  });
  assert.equal(done, undefined);
  assert.deepEqual(devices.list(), []);
});

test("a client sending the old ade identity cannot pair; the fsf identity does", async () => {
  const { pairing, devices } = await setup();
  const old = await begin(pairing);
  const stale = finishLogin({
    clientLoginState: old.client.clientLoginState,
    loginResponse: old.started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
    client: "ade",
  });
  assert.equal(stale, undefined, "a client built before the rename gets no proof");
  assert.deepEqual(devices.list(), []);
  // The identity both sides use now pairs against the same registered password.
  const fresh = await begin(pairing);
  const done = finishLogin({
    clientLoginState: fresh.client.clientLoginState,
    loginResponse: fresh.started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
    client: "fsf",
  });
  assert.ok(done, "a client sending fsf identity pairs");
  const finished = await pairing.finish(
    input({ loginId: fresh.started.body.loginId, finishLoginRequest: done.finishLoginRequest }),
  );
  assert.equal(finished.status, 200);
  assert.equal(devices.list().length, 1);
});

test("a pairing record written with the old ade identity is not read: set the password again", async () => {
  const { dataDir } = await setup();
  const file = path.join(dataDir, "pairing.json");
  const record = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(record.userIdentifier, "fsf");
  writeFileSync(file, JSON.stringify({ ...record, userIdentifier: "ade" }));
  assert.equal(readPairing(dataDir), null, "the old record counts as no pairing at all");
  assert.equal(pairingFileExists(dataDir), true, "the file stays on disk, it is just unusable");
  await setPassword({ dataDir, password: PASSWORD, fingerprint: FP });
  assert.equal(readPairing(dataDir)?.userIdentifier, "fsf");
});

test("a wrong password never gets as far as the server, and a forged finish is refused alike", async () => {
  const { pairing, devices } = await setup();
  const { client, started } = await begin(pairing, { password: "not the password" });
  assert.equal(
    finishLogin({
      clientLoginState: client.clientLoginState,
      loginResponse: started.body.loginResponse,
      password: "not the password",
      fingerprint: FP,
    }),
    undefined,
  );
  const forged = await pairing.finish(
    input({ loginId: started.body.loginId, finishLoginRequest: "AAAA" }),
  );
  assert.deepEqual([forged.status, forged.body], [401, { error: "Wrong password." }]);
  assert.deepEqual(devices.list(), []);
});

test("every finish failure gives the same answer", async () => {
  const { pairing, clock } = await setup();
  const good = await begin(pairing, { address: "10.0.0.1" });
  const goodFinish = finishLogin({
    clientLoginState: good.client.clientLoginState,
    loginResponse: good.started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
  });
  const answers = [];
  // Unknown id.
  answers.push(
    await pairing.finish(
      input({
        address: "10.0.0.1",
        loginId: "f".repeat(32),
        finishLoginRequest: goodFinish.finishLoginRequest,
      }),
    ),
  );
  // Another address replaying the id.
  answers.push(
    await pairing.finish(
      input({
        address: "10.0.0.2",
        loginId: good.started.body.loginId,
        finishLoginRequest: goodFinish.finishLoginRequest,
      }),
    ),
  );
  // The id was taken out by that attempt, so even the right address is refused now.
  answers.push(
    await pairing.finish(
      input({
        address: "10.0.0.1",
        loginId: good.started.body.loginId,
        finishLoginRequest: goodFinish.finishLoginRequest,
      }),
    ),
  );
  // Garbage.
  const other = await begin(pairing, { address: "10.0.0.3" });
  answers.push(
    await pairing.finish(
      input({
        address: "10.0.0.3",
        loginId: other.started.body.loginId,
        finishLoginRequest: "nope",
      }),
    ),
  );
  // Expired.
  const late = await begin(pairing, { address: "10.0.0.4" });
  clock.now += 61_000;
  answers.push(
    await pairing.finish(
      input({
        address: "10.0.0.4",
        loginId: late.started.body.loginId,
        finishLoginRequest: "nope",
      }),
    ),
  );
  for (const answer of answers)
    assert.deepEqual([answer.status, answer.body], [401, { error: "Wrong password." }]);
});

test("a login id works once: a replay of the whole exchange creates nothing", async () => {
  const { pairing, devices } = await setup();
  const { client, started } = await begin(pairing);
  const done = finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
  });
  const send = () =>
    pairing.finish(
      input({ loginId: started.body.loginId, finishLoginRequest: done.finishLoginRequest }),
    );
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 401);
  assert.equal(devices.list().length, 1);
});

test("a login expires after 60 seconds", async () => {
  const { pairing, devices, clock } = await setup();
  const { client, started } = await begin(pairing);
  const done = finishLogin({
    clientLoginState: client.clientLoginState,
    loginResponse: started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
  });
  clock.now += 60_001;
  const late = await pairing.finish(
    input({ loginId: started.body.loginId, finishLoginRequest: done.finishLoginRequest }),
  );
  assert.equal(late.status, 401);
  assert.deepEqual(devices.list(), []);
  // Just inside the window works.
  const again = await begin(pairing);
  const ok = finishLogin({
    clientLoginState: again.client.clientLoginState,
    loginResponse: again.started.body.loginResponse,
    password: PASSWORD,
    fingerprint: FP,
  });
  clock.now += 59_000;
  assert.equal(
    (
      await pairing.finish(
        input({ loginId: again.started.body.loginId, finishLoginRequest: ok.finishLoginRequest }),
      )
    ).status,
    200,
  );
});

test("five attempts without a success lock the address for 1, 2, 4 ... minutes, capped at an hour", async () => {
  const { pairing, clock } = await setup();
  const attempt = (address = "203.0.113.5") =>
    pairing.start(
      input({
        address,
        deviceName: "x",
        startLoginRequest: startLogin("whatever1").startLoginRequest,
      }),
    );
  for (let i = 0; i < 5; i++) assert.equal((await attempt()).status, 200, `attempt ${i + 1}`);
  const locked = await attempt();
  assert.equal(locked.status, 429);
  assert.equal(locked.body.retryAfter, 60);
  assert.equal(locked.headers["retry-after"], "60");
  // Locked means locked: still refused, with the time left.
  clock.now += 30_000;
  assert.equal((await attempt()).body.retryAfter, 30);
  // Another address is unaffected.
  assert.equal((await attempt("203.0.113.6")).status, 200);
  const waits = [60];
  for (let round = 0; round < 8; round++) {
    clock.now += waits.at(-1) * 1000;
    for (let i = 0; i < 5; i++) assert.equal((await attempt()).status, 200);
    const next = await attempt();
    assert.equal(next.status, 429);
    waits.push(next.body.retryAfter);
  }
  assert.deepEqual(waits, [60, 120, 240, 480, 960, 1920, 3600, 3600, 3600]);
});

test("a successful pairing clears the address's count", async () => {
  const { pairing } = await setup();
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 4; i++)
      await pairing.start(
        input({ deviceName: "x", startLoginRequest: startLogin("whatever1").startLoginRequest }),
      );
    const { client, started } = await begin(pairing);
    assert.equal(started.status, 200, `round ${round}`);
    const done = finishLogin({
      clientLoginState: client.clientLoginState,
      loginResponse: started.body.loginResponse,
      password: PASSWORD,
      fingerprint: FP,
    });
    assert.equal(
      (
        await pairing.finish(
          input({ loginId: started.body.loginId, finishLoginRequest: done.finishLoginRequest }),
        )
      ).status,
      200,
    );
  }
});

test("guessing finish ids counts against the same limit", async () => {
  const { pairing } = await setup();
  const guess = () => pairing.finish(input({ loginId: "e".repeat(32), finishLoginRequest: "x" }));
  for (let i = 0; i < 5; i++) assert.equal((await guess()).status, 401);
  assert.equal((await guess()).status, 429);
  const start = await pairing.start(
    input({ deviceName: "x", startLoginRequest: startLogin("whatever1").startLoginRequest }),
  );
  assert.equal(start.status, 429, "start and finish share the limit");
});

test("pairing over plain HTTP, with bad input, or with pairing off is refused", async () => {
  const { pairing, dataDir } = await setup();
  const client = startLogin(PASSWORD);
  const plain = await pairing.start({
    address: "a",
    tls: false,
    deviceName: "x",
    startLoginRequest: client.startLoginRequest,
  });
  assert.deepEqual(
    [plain.status, plain.body],
    [400, { error: "Pairing needs the encrypted connection." }],
  );
  const finishPlain = await pairing.finish({
    address: "a",
    tls: false,
    loginId: "x",
    finishLoginRequest: "y",
  });
  assert.equal(finishPlain.status, 400);
  for (const bad of [
    { deviceName: "", startLoginRequest: client.startLoginRequest },
    { deviceName: "x".repeat(65), startLoginRequest: client.startLoginRequest },
    { deviceName: "line\nbreak", startLoginRequest: client.startLoginRequest },
    { deviceName: 5, startLoginRequest: client.startLoginRequest },
    { deviceName: "ok", startLoginRequest: 5 },
    { deviceName: "ok", startLoginRequest: "not opaque" },
  ])
    assert.equal(
      (await pairing.start(input({ address: `b${Math.random()}`, ...bad }))).status,
      400,
      JSON.stringify(bad),
    );
  removePairing(dataDir);
  const off = await pairing.start(
    input({ address: "c", deviceName: "x", startLoginRequest: client.startLoginRequest }),
  );
  assert.equal(off.status, 404);
  assert.equal(pairing.enabled(), false);
});

test("a password set for another certificate is not offered", async () => {
  const { pairing } = await setup({ fingerprint: "cd".repeat(32) });
  assert.equal(pairing.enabled(), false);
  const client = startLogin(PASSWORD);
  const res = await pairing.start(
    input({ deviceName: "x", startLoginRequest: client.startLoginRequest }),
  );
  assert.equal(res.status, 404);
});

/** An attempt that costs the server a real OPAQUE start but no client work. */
const REQUEST = startLogin("whatever1").startLoginRequest;
const attemptFrom = (pairing, address) =>
  pairing.start(input({ address, deviceName: "x", startLoginRequest: REQUEST }));

test("global cap: the 41st attempt in a minute is refused and leaves no trace", async () => {
  const { pairing, clock } = await setup();
  for (let i = 0; i < 40; i++)
    assert.equal((await attemptFrom(pairing, `198.51.100.${i}`)).status, 200);
  const tracked = pairing.trackedAddresses();
  assert.equal(tracked, 40);
  const refused = await attemptFrom(pairing, "198.51.100.200");
  assert.equal(refused.status, 429);
  assert.equal(refused.body.retryAfter, 60);
  assert.equal(pairing.trackedAddresses(), tracked, "a refused request adds no entry");
  clock.now += 61_000;
  assert.equal((await attemptFrom(pairing, "198.51.100.200")).status, 200);
});

test("the table of tracked addresses is capped and never drops a locked address", async () => {
  const { dataDir, clock } = await setup();
  const devices = createDeviceStore(dataDir, { now: () => clock.now });
  const pairing = createPairing({
    dataDir,
    devices,
    getFingerprint: () => FP,
    now: () => clock.now,
    globalLimit: 10_000,
    maxTracked: 8,
  });
  for (let i = 0; i < 6; i++) await attemptFrom(pairing, "203.0.113.1");
  assert.equal((await attemptFrom(pairing, "203.0.113.1")).status, 429, "locked");
  for (let i = 0; i < 40; i++) await attemptFrom(pairing, `192.0.2.${i}`);
  assert.ok(pairing.trackedAddresses() <= 8, `tracked ${pairing.trackedAddresses()}`);
  assert.equal((await attemptFrom(pairing, "203.0.113.1")).status, 429, "still locked");
  // When every slot is a lockout, a new address is refused rather than growing the table.
  const full = createPairing({
    dataDir,
    devices,
    getFingerprint: () => FP,
    now: () => clock.now,
    globalLimit: 10_000,
    maxTracked: 1,
  });
  for (let i = 0; i < 6; i++) await attemptFrom(full, "203.0.113.1");
  assert.equal((await attemptFrom(full, "192.0.2.99")).status, 429);
  assert.equal(full.trackedAddresses(), 1);
});

test("IPv4-mapped IPv6 is the IPv4 address, and IPv6 is limited per /64", async () => {
  const { addressKey } = await import("./pairing.mjs");
  assert.equal(addressKey("::ffff:192.0.2.7"), "192.0.2.7");
  assert.equal(addressKey("192.0.2.7"), "192.0.2.7");
  assert.equal(addressKey("2001:db8:0:1::1"), addressKey("2001:DB8:0:1:ffff:0:0:2"));
  assert.notEqual(addressKey("2001:db8:0:1::1"), addressKey("2001:db8:0:2::1"));
  assert.equal(addressKey("fe80::1%eth0"), addressKey("fe80::2"));
  const { pairing } = await setup();
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await attemptFrom(pairing, i % 2 ? "::ffff:192.0.2.7" : "192.0.2.7")).status,
      200,
    );
  assert.equal((await attemptFrom(pairing, "::ffff:192.0.2.7")).status, 429);
  for (let i = 0; i < 5; i++) await attemptFrom(pairing, `2001:db8:0:1::${i + 1}`);
  assert.equal((await attemptFrom(pairing, "2001:db8:0:1::ffff")).status, 429);
  assert.equal((await attemptFrom(pairing, "2001:db8:0:2::1")).status, 200);
});
