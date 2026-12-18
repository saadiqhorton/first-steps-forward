import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { findOnPath } from "../main/find-bin.ts";

function tree() {
  const root = mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const a = path.join(root, "a");
  const b = path.join(root, "b");
  mkdirSync(a);
  mkdirSync(b);
  return { root, a, b };
}

test("posix: first executable match on PATH wins; non-executables are skipped", { skip: process.platform === "win32" }, () => {
  const { root, a, b } = tree();
  try {
    writeFileSync(path.join(a, "fsf"), "#!/bin/sh\n");
    chmodSync(path.join(a, "fsf"), 0o644); // not executable
    writeFileSync(path.join(b, "fsf"), "#!/bin/sh\n");
    chmodSync(path.join(b, "fsf"), 0o755);
    const env = { PATH: [a, b].join(":") };
    assert.equal(findOnPath("fsf", { env, platform: "linux" }), path.join(b, "fsf"));
    assert.equal(findOnPath("missing", { env, platform: "linux" }), null);
    mkdirSync(path.join(a, "dir-not-file"));
    assert.equal(findOnPath("dir-not-file", { env, platform: "linux" }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("windows: Path in any case, PATHEXT order, quoted dirs", () => {
  const { root, a, b } = tree();
  try {
    writeFileSync(path.join(b, "fsf.cmd"), "@echo off\n");
    writeFileSync(path.join(b, "fsf.exe"), "");
    const env = { Path: `"${a}";${b}`, PATHEXT: ".EXE;.CMD" };
    assert.equal(findOnPath("fsf", { env, platform: "win32" }), path.join(b, "fsf.exe"));
    assert.equal(findOnPath("fsf", { env: { Path: b, PATHEXT: ".CMD" }, platform: "win32" }), path.join(b, "fsf.cmd"));
    // Default PATHEXT when unset, and an explicit extension is used as-is.
    assert.equal(findOnPath("fsf", { env: { PATH: b }, platform: "win32" }), path.join(b, "fsf.exe"));
    assert.equal(findOnPath("fsf.cmd", { env: { PATH: b }, platform: "win32" }), path.join(b, "fsf.cmd"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("names with a path separator are refused", () => {
  assert.equal(findOnPath("../fsf", { env: { PATH: "/usr/bin" }, platform: "linux" }), null);
  assert.equal(findOnPath("", { env: { PATH: "/usr/bin" }, platform: "linux" }), null);
});
