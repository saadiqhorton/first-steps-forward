import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn } from "cross-spawn";
import { classifySshFailure } from "../main/ssh/classify.ts";
import type { SshRunResult } from "../main/ssh/run.ts";
import { writeFakeSsh } from "./fixtures/fake-ssh.ts";

const base: SshRunResult = {
  code: 255,
  signal: null,
  stdout: "",
  stderr: "",
  timedOut: false,
  notFound: false,
  spawnError: null,
  stdinError: null,
};
const fail = (stderr: string, extra: Partial<SshRunResult> = {}) => classifySshFailure({ ...base, stderr, ...extra }, "me@box");

test("success is not a failure", () => {
  assert.equal(classifySshFailure({ ...base, code: 0 }), null);
});

test("ssh not found", () => {
  const f = classifySshFailure({ ...base, code: null, notFound: true, spawnError: "ssh was not found" });
  assert.equal(f?.code, "ssh-missing");
  assert.match(f?.message ?? "", /OpenSSH client/);
});

test("ssh could not start for another reason shows that reason", () => {
  const f = classifySshFailure({ ...base, code: null, spawnError: "spawn EACCES" });
  assert.equal(f?.code, "ssh-start");
  assert.match(f?.message ?? "", /spawn EACCES/);
});

test("our own timeout", () => {
  const f = classifySshFailure({ ...base, code: null, signal: "SIGTERM", timedOut: true });
  assert.equal(f?.code, "timeout");
});

test("a signal without a timeout is reported with its name", () => {
  const f = classifySshFailure({ ...base, code: null, signal: "SIGKILL" });
  assert.equal(f?.code, "signal");
  assert.match(f?.message ?? "", /SIGKILL/);
});

test("publickey denial offers the agent and config hint, with the real line as detail", () => {
  const f = fail("me@box: Permission denied (publickey).\n");
  assert.equal(f?.code, "auth");
  assert.match(f?.message ?? "", /ssh-add/);
  assert.equal(f?.detail, "me@box: Permission denied (publickey).");
});

test("a password denial is an auth failure too, without the key hint", () => {
  const f = fail("me@box: Permission denied (password).\n");
  assert.equal(f?.code, "auth");
  assert.doesNotMatch(f?.message ?? "", /ssh-add/);
});

test("unknown host key: the fingerprint ssh printed is shown and nothing is accepted", () => {
  const f = fail("The authenticity of host 'box (192.0.2.10)' can't be established.\nED25519 key fingerprint is SHA256:abcFAKE.\nHost key verification failed.\n");
  assert.equal(f?.code, "host-key-unknown");
  assert.equal(f?.detail, "Fingerprint: SHA256:abcFAKE");
  assert.match(f?.message ?? "", /ssh me@box/);
});

test("changed host key is never an accept: it names ssh-keygen -R and the new fingerprint", () => {
  const f = fail("@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nThe fingerprint for the ED25519 key sent by the remote host is\nSHA256:newFAKE.\nHost key verification failed.\n");
  assert.equal(f?.code, "host-key-changed");
  assert.match(f?.message ?? "", /ssh-keygen -R box/);
  assert.equal(f?.detail, "Fingerprint: SHA256:newFAKE", "the sentence period is not part of the fingerprint");
});

test("could not resolve the host name", () => {
  const f = fail("ssh: Could not resolve hostname nobox.invalid: Name or service not known\n");
  assert.equal(f?.code, "unresolved-host");
  assert.match(f?.detail ?? "", /nobox\.invalid/);
});

test("connection refused", () => {
  const f = fail("ssh: connect to host 127.0.0.1 port 1: Connection refused\n");
  assert.equal(f?.code, "refused");
});

test("connection timed out", () => {
  const f = fail("ssh: connect to host 192.0.2.9 port 22: Connection timed out\n");
  assert.equal(f?.code, "timed-out");
});

test("unknown stderr is shown as it is, and truncated, not replaced", () => {
  const text = "ssh: something new happened\n";
  assert.equal(fail(text)?.message, "ssh: something new happened");
  const long = "x".repeat(2000);
  const shown = fail(long)?.message ?? "";
  assert.equal(shown.length, 400);
  assert.ok(shown.endsWith("…"));
  assert.ok(shown.startsWith("xxxx"));
});

test("a non-255 exit with no stderr says so, and a 255 with no stderr says so", () => {
  assert.equal(classifySshFailure({ ...base, code: 3, stderr: "" })?.message, "ssh exited with code 3 and printed nothing.");
  assert.equal(fail("")?.message, "ssh exited with code 255 and printed nothing.");
});

test("a non-255 exit is unknown even when its text looks known (the remote command's code is its own)", () => {
  const f = classifySshFailure({ ...base, code: 1, stderr: "Permission denied (publickey).\n" }, "me@box");
  assert.equal(f?.code, "unknown");
});

/** One fake ssh run, collected the way classifySshFailure reads it. A test helper: the app runs ssh as a tunnel. */
function runOnce(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<SshRunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => (stdout += chunk));
    child.stderr?.on("data", (chunk: string) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), 10_000);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut: false, notFound: false, spawnError: null, stdinError: null });
    });
  });
}

test("fake ssh scenarios produce the matching message end to end", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ssh-classify-"));
  try {
    const bin = writeFakeSsh(path.join(root, "bin"));
    const cases: [string, string][] = [
      ["auth-denied", "auth"],
      ["hostkey-unknown", "host-key-unknown"],
      ["hostkey-changed", "host-key-changed"],
      ["unresolved", "unresolved-host"],
      ["refused", "refused"],
      ["other", "unknown"],
    ];
    for (const [scenario, code] of cases) {
      const result = await runOnce(bin, ["--", "me@box"], { PATH: path.dirname(bin), FAKE_SSH_SCENARIO: scenario });
      assert.equal(result.code, 255, scenario);
      assert.equal(classifySshFailure(result, "me@box")?.code, code, scenario);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
