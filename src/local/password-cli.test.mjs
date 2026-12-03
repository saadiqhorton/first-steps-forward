import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { needsPasswordTip, runPasswordCommand } from "./password-cli.mjs";
import { readPairing } from "./pairing.mjs";

const root = mkdtempSync(path.join(os.tmpdir(), "ade-pwcli-"));
process.once("exit", () => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => path.join(root, `d${n++}`);
const FP = "12".repeat(32);

/** Runs the command with scripted answers; returns what it printed and its exit code. */
async function run(dataDir, { answers = [], ...options } = {}) {
  const out = [];
  const err = [];
  const asked = [];
  const code = await runPasswordCommand({
    dataDir,
    interactive: true,
    fingerprint: async () => FP,
    prompt: async (question) => {
      asked.push(question);
      if (!answers.length) throw new Error("asked too many times");
      return answers.shift();
    },
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    ...options,
  });
  return { code, out, err, asked };
}

test("sets the password: record contents, mode, and no password on disk", async () => {
  const dataDir = fresh();
  assert.equal(needsPasswordTip(dataDir), true);
  const { code, out, asked } = await run(dataDir, {
    answers: ["a long password", "a long password"],
  });
  assert.equal(code, 0);
  assert.equal(asked.length, 2);
  assert.match(out.join("\n"), /Pairing is on\..*ade --remote.*connect to this computer's address/);
  const file = path.join(dataDir, "pairing.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const record = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(record).sort(), [
    "certFingerprint",
    "createdAt",
    "registrationRecord",
    "serverSetup",
    "userIdentifier",
  ]);
  assert.equal(record.userIdentifier, "ade");
  assert.equal(record.certFingerprint, FP);
  assert.ok(record.serverSetup.length > 100 && record.registrationRecord.length > 100);
  assert.equal(readFileSync(file, "utf8").includes("a long password"), false);
  assert.ok(Date.parse(record.createdAt) > 0);
  assert.equal(needsPasswordTip(dataDir), false);
});

test("changing the password keeps serverSetup and the paired devices", async () => {
  const dataDir = fresh();
  await run(dataDir, { answers: ["first password", "first password"] });
  const before = readPairing(dataDir);
  writeFileSync(path.join(dataDir, "devices.json"), '{"devices":[]}\n');
  const { code, out } = await run(dataDir, { answers: ["second password", "second password"] });
  assert.equal(code, 0);
  assert.match(out.join("\n"), /changed/);
  const after = readPairing(dataDir);
  assert.equal(after.serverSetup, before.serverSetup);
  assert.notEqual(after.registrationRecord, before.registrationRecord);
  assert.equal(statSync(path.join(dataDir, "pairing.json")).mode & 0o777, 0o600);
  assert.equal(readFileSync(path.join(dataDir, "devices.json"), "utf8"), '{"devices":[]}\n');
});

test("short, mismatched and cancelled prompts change nothing and exit 1", async () => {
  const dataDir = fresh();
  const short = await run(dataDir, { answers: ["short"] });
  assert.equal(short.code, 1);
  assert.match(short.err.join(), /at least 8/);
  const mismatch = await run(dataDir, { answers: ["long enough one", "long enough two"] });
  assert.equal(mismatch.code, 1);
  assert.match(mismatch.err.join(), /do not match/);
  const cancelled = await run(dataDir, {
    prompt: async () => {
      throw new Error("Cancelled.");
    },
  });
  assert.equal(cancelled.code, 1);
  assert.equal(existsSync(path.join(dataDir, "pairing.json")), false);
  const exactly8 = await run(dataDir, { answers: ["12345678", "12345678"] });
  assert.equal(exactly8.code, 0);
});

test("without a terminal it explains and exits 1, and never prompts", async () => {
  const dataDir = fresh();
  const { code, err, asked } = await run(dataDir, { interactive: false });
  assert.equal(code, 1);
  assert.equal(asked.length, 0);
  assert.match(err.join(), /needs a terminal/);
  assert.equal(existsSync(path.join(dataDir, "pairing.json")), false);
});

test("--off deletes the pairing file and keeps the devices", async () => {
  const dataDir = fresh();
  await run(dataDir, { answers: ["first password", "first password"] });
  writeFileSync(path.join(dataDir, "devices.json"), '{"devices":[]}\n');
  const off = await run(dataDir, { off: true, interactive: false });
  assert.equal(off.code, 0);
  assert.equal(existsSync(path.join(dataDir, "pairing.json")), false);
  assert.equal(existsSync(path.join(dataDir, "devices.json")), true);
  const again = await run(dataDir, { off: true });
  assert.equal(again.code, 0);
  assert.match(again.out.join(), /No ADE password was set/);
});

test("the ade command: password needs a terminal, --off works, and --off is not for other commands", () => {
  const home = fresh();
  mkdirSync(path.join(home, ".ade"), { recursive: true });
  writeFileSync(path.join(home, ".ade", "pairing.json"), "{}");
  const bin = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "..",
    "..",
    "bin",
    "ade.mjs",
  );
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const spawn = (...args) =>
    spawnSync(process.execPath, [bin, ...args], { env, encoding: "utf8", input: "", shell: false });
  const piped = spawn("password");
  assert.equal(piped.status, 1);
  assert.match(piped.stderr, /needs a terminal/);
  assert.equal(existsSync(path.join(home, ".ade", "pairing.json")), true);
  const off = spawn("password", "--off");
  assert.equal(off.status, 0, off.stderr);
  assert.equal(existsSync(path.join(home, ".ade", "pairing.json")), false);
  const misuse = spawn("doctor", "--off");
  assert.equal(misuse.status, 1);
  assert.match(misuse.stderr, /ade password/);
});

test("readSecret never echoes what is typed, handles backspace, and Ctrl-C cancels", async () => {
  const { PassThrough } = await import("node:stream");
  const { readSecret } = await import("./password-cli.mjs");
  const make = () => {
    const input = Object.assign(new PassThrough(), { setRawMode() {} });
    const output = new PassThrough();
    let shown = "";
    output.on("data", (chunk) => (shown += chunk));
    return { input, output, shown: () => shown };
  };
  const typed = make();
  const pending = readSecret("Password: ", typed);
  typed.input.write("hunterX\u007f2");
  typed.input.write("\r");
  assert.equal(await pending, "hunter2");
  assert.equal(typed.shown(), "Password: \n");
  const cancelled = make();
  const stopped = readSecret("Password: ", cancelled);
  cancelled.input.write("abc\u0003");
  await assert.rejects(stopped, /Cancelled/);
  assert.equal(cancelled.shown().includes("abc"), false);
});

test("readSecret ignores escape sequences such as arrow keys, even split across chunks", async () => {
  const { PassThrough } = await import("node:stream");
  const { readSecret } = await import("./password-cli.mjs");
  const input = Object.assign(new PassThrough(), { setRawMode() {} });
  const output = new PassThrough();
  const pending = readSecret("P: ", { input, output });
  input.write("ab\u001b[Acd\u001b[1;5Dx\u001bOHy\u001b");
  input.write("[");
  input.write("Fz\u001bq\r");
  assert.equal(await pending, "abcdxyz");
});

test("tells the user the real address to connect to", async () => {
  const { out } = await run(fresh(), {
    answers: ["a long password", "a long password"],
    connectTo: "192.168.1.135:3100",
  });
  assert.match(out.join("\n"), /connect to 192\.168\.1\.135:3100 and enter this password/);
});
