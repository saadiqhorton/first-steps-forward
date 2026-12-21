import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn } from "cross-spawn";
import { tunnelArgs } from "../main/ssh/args.ts";
import { resolveSsh } from "../main/ssh/run.ts";
import { startFixture } from "./fixtures/fsf-fixture.ts";
import { writeFakeSsh } from "./fixtures/fake-ssh.ts";

const posix = { skip: process.platform === "win32" };

function tempRoot(): string {
  return mkdtempSync(path.join(os.tmpdir(), "ssh-run-"));
}

/** A free loopback port: listen on 0, read it, close. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

test("resolveSsh: PATH first on Windows (ssh.exe), then the OpenSSH feature folder", () => {
  const root = tempRoot();
  try {
    const dir = path.join(root, "bin");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "ssh.exe"), "");
    assert.equal(resolveSsh({ env: { Path: dir, PATHEXT: ".EXE" }, platform: "win32" }), path.join(dir, "ssh.exe"));

    const fixed = "C:\\Windows\\System32\\OpenSSH\\ssh.exe";
    assert.equal(resolveSsh({ env: {}, platform: "win32", exists: (f) => f === fixed }), fixed);
    assert.equal(resolveSsh({ env: {}, platform: "win32", exists: () => false }), null);
    assert.equal(resolveSsh({ env: {}, platform: "linux", exists: () => true }), null, "no fixed path off Windows");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a tunnel built by tunnelArgs carries bytes from the local port to the remote FSF", posix, async () => {
  const root = tempRoot();
  const fsf = await startFixture({ name: "remote fsf (fixture)", hello: true });
  const bin = writeFakeSsh(path.join(root, "bin"));
  const localPort = await freePort();
  const child = spawn(bin, tunnelArgs({ target: "me@box", localPort, remotePort: fsf.port }), {
    env: { PATH: path.dirname(bin), FAKE_SSH_SCENARIO: "ok" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the fake tunnel never started")), 10_000);
      child.stdout?.on("data", (chunk: Buffer) => {
        if (chunk.toString("utf8").includes("forwarding")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const res = await fetch(`http://127.0.0.1:${localPort}/api/hello`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { name?: string };
    assert.equal(body.name, "remote fsf (fixture)");
  } finally {
    child.kill();
    await fsf.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("drop-after-ms: the tunnel process exits 255 with ssh's own closing line", posix, async () => {
  const root = tempRoot();
  try {
    const bin = writeFakeSsh(path.join(root, "bin"));
    const localPort = await freePort();
    const child = spawn(bin, tunnelArgs({ target: "me@box", localPort, remotePort: 1 }), {
      env: { PATH: path.dirname(bin), FAKE_SSH_SCENARIO: "drop-after-ms", FAKE_SSH_DROP_MS: "200" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    assert.equal(code, 255);
    assert.match(stderr, /closed by remote host/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
