import test from "node:test";
import assert from "node:assert/strict";
import { canUpdateHarness, pickerHarnessStatus } from "./harnessStatus.mjs";

test("picker offers in-app update for every known install source", () => {
  for (const method of [
    "npm",
    "pnpm",
    "yarn",
    "bun",
    "volta",
    "brew",
    "mise",
    "native",
    "script",
    "cargo",
    "pipx",
    "uv",
    "winget",
    "scoop",
  ]) {
    const status = pickerHarnessStatus({
      installed: true,
      signedIn: true,
      installMethod: method,
      updateAvailable: true,
      latestVersion: "2.0.0",
    });
    assert.equal(status.kind, "update", method);
    assert.equal(status.label, "Update to 2.0.0");
    assert.equal(canUpdateHarness({ installMethod: method }), true, method);
  }
});

test("picker only shows a manual message when the source is unknowable", () => {
  const status = pickerHarnessStatus({
    installed: true,
    signedIn: true,
    installMethod: "other",
    updateAvailable: true,
    latestVersion: "2.0.0",
    installPath: "/opt/codex/bin/codex",
    updateHint:
      "OpenAI Codex is installed at /opt/codex/bin/codex, but ADE cannot tell which package manager put it there. Set an update command (argv) in settings.",
  });
  assert.equal(status.kind, "other-update");
  assert.match(status.label, /\/opt\/codex\/bin\/codex/);
  assert.match(status.label, /update command \(argv\)/i);
  assert.equal(status.label.includes("managed outside npm"), false);
});

test("a custom override makes an other install updatable", () => {
  const agent = {
    installed: true,
    signedIn: true,
    installMethod: "other",
    updateAvailable: true,
    latestVersion: "2.0.0",
    updateArgv: ["uv", "tool", "upgrade", "dsh"],
  };
  assert.equal(canUpdateHarness(agent), true);
  assert.equal(pickerHarnessStatus(agent).kind, "update");
});

test("equal versions are Ready, not Update available", () => {
  assert.deepEqual(
    pickerHarnessStatus({
      installed: true,
      signedIn: true,
      installMethod: "npm",
      updateAvailable: false,
      version: "1.1.0",
      latestVersion: "1.1.0",
    }),
    { kind: "ready", label: "Ready" },
  );
});

test("custom missing without an install command stays Command not found", () => {
  assert.deepEqual(
    pickerHarnessStatus({
      custom: true,
      installed: false,
      installMethod: "missing",
      harness: { install: "" },
    }),
    { kind: "missing", label: "Command not found" },
  );
  assert.equal(
    pickerHarnessStatus({
      custom: true,
      installed: false,
      installMethod: "missing",
      harness: { install: "uv tool install dsh" },
    }).kind,
    "install",
  );
});
