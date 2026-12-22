import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { SESSION_SCRIPT, checkNodeVersion, floorFromEngines, NODE_FLOOR } from "../main/ssh/ensure.ts";

// The remote script of a session (ensure.ts). The probe, install and start steps are bodies inside it, so
// these checks read the one constant the Desktop sends. The end-to-end behaviour is in ssh-session.test.ts.

test("the session script holds no target and no port: those travel in argv only", () => {
  for (const text of ["me@box", "ops@other-host", "51234", "51235", "3100"]) assert.equal(SESSION_SCRIPT.includes(text), false, text);
});

test("the probe starts nothing; only the start step runs nohup, and the start step polls hello for 30 seconds", () => {
  assert.equal(SESSION_SCRIPT.match(/nohup/g)?.length, 1, "exactly one nohup: the start step");
  assert.match(SESSION_SCRIPT, /nohup "\$fsf_bin" --port "\$port"/);
  assert.match(SESSION_SCRIPT, /while \[ "\$i" -lt 30 \]/, "the start step polls hello for 30 seconds");
});

test("npm i -g only runs after the install answer, and `skip` never reaches it", () => {
  assert.equal(SESSION_SCRIPT.match(/npm i -g/g)?.length, 1, "one install step");
  const ask = SESSION_SCRIPT.indexOf("FSF-ASK install");
  const install = SESSION_SCRIPT.indexOf("npm i -g");
  assert.ok(ask >= 0 && ask < install, "the question comes before the install");
  assert.match(SESSION_SCRIPT, /if \[ "\$answer" != "install" \]; then echo "FSF-FAIL install-declined"; exit 1; fi/);
});

test("the key line handler: an ssh-ed25519 line is appended once (umask 077), with FSF-KEY markers", () => {
  assert.match(SESSION_SCRIPT, /"ssh-ed25519 "\*\)/, "only an ssh-ed25519 line is handled");
  assert.match(SESSION_SCRIPT, /umask 077/);
  assert.doesNotMatch(SESSION_SCRIPT, /grep/, "the duplicate check is plain sh: a remote box may not have grep");
  assert.match(SESSION_SCRIPT, /FSF-KEY added/);
  assert.match(SESSION_SCRIPT, /FSF-KEY present/);
});

test("checkNodeVersion compares against the floor, not as text", () => {
  const floor = "22.12.0";
  assert.deepEqual(checkNodeVersion("v22.12.0", floor), { ok: true });
  assert.deepEqual(checkNodeVersion("v22.14.0", floor), { ok: true });
  assert.deepEqual(checkNodeVersion("v23.0.0", floor), { ok: true });
  assert.deepEqual(checkNodeVersion("v22.11.9", floor), { ok: false, reason: "old" });
  assert.deepEqual(checkNodeVersion("v20.11.0", floor), { ok: false, reason: "old" });
  assert.deepEqual(checkNodeVersion("v2.0.0", floor), { ok: false, reason: "old" });
  assert.deepEqual(checkNodeVersion("22", floor), { ok: false, reason: "unreadable" });
  assert.deepEqual(checkNodeVersion("", floor), { ok: false, reason: "unreadable" });
});

test("the floor is read from the root package.json engines", async () => {
  const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../package.json"), "utf8")) as { engines: { node: string } };
  assert.equal(floorFromEngines(pkg.engines.node), NODE_FLOOR);
  assert.equal(NODE_FLOOR, "22.12.0");
  assert.throws(() => floorFromEngines("^22"), /engines\.node/);
  assert.throws(() => floorFromEngines(undefined), /engines\.node/);
});

