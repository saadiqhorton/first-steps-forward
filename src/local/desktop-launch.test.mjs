import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { desktopInstallArgs, desktopRunArgs, desktopTarget } from "./desktop-launch.mjs";

test("targets per platform; dist is refused where it is unsupported", () => {
  assert.deepEqual(desktopTarget("dev", "linux"), { ok: true, target: "dev" });
  assert.deepEqual(desktopTarget("dist", "win32"), { ok: true, target: "dist:win" });
  assert.equal(desktopTarget("dist", "freebsd").ok, false);
  assert.equal(desktopTarget("nope", "linux").ok, false);
});

test("a desktop path with spaces and forwarded args stay single argv entries", () => {
  const dir = "C:\\Users\\A B\\ade repo\\desktop";
  assert.deepEqual(desktopInstallArgs(dir), ["--prefix", dir, "ci"]);
  assert.deepEqual(desktopRunArgs(dir, "dev", ["--flag", "a & b", '"q"']), [
    "--prefix",
    dir,
    "run",
    "dev",
    "--",
    "--",
    "--flag",
    "a & b",
    '"q"',
  ]);
  assert.deepEqual(desktopRunArgs(dir, "dev"), ["--prefix", dir, "run", "dev"]);
});

test("scripts/desktop.mjs never asks for a shell", () => {
  const source = readFileSync(new URL("../../scripts/desktop.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /shell:\s*true/);
  assert.doesNotMatch(source, /shell:\s*process/);
});
