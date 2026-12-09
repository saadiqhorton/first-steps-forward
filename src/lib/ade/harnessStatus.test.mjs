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
    "pacman",
    "aur",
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

test("built-in unknown source still offers in-app update", () => {
  const status = pickerHarnessStatus({
    id: "codex",
    installed: true,
    signedIn: true,
    installMethod: "other",
    updateAvailable: true,
    latestVersion: "2.0.0",
    installPath: "/opt/codex/bin/codex",
    harness: {
      install: "npm install -g @openai/codex",
      update: "npm install -g @openai/codex@latest",
    },
  });
  assert.equal(status.kind, "update");
  assert.equal(status.label, "Update to 2.0.0");
  assert.equal(canUpdateHarness({ installMethod: "other" }), true);
});

test("picker only shows a manual message for a custom harness with no updater", () => {
  const status = pickerHarnessStatus({
    custom: true,
    installed: true,
    signedIn: true,
    installMethod: "other",
    updateAvailable: true,
    latestVersion: "2.0.0",
    installPath: "/opt/dsh/bin/dsh",
    harness: { install: "", update: "" },
    updateHint:
      "DeepSeek is installed at /opt/dsh/bin/dsh. ADE cannot tell how this custom harness was installed, and no update command is set. Add an update command (argv) when you edit it.",
  });
  assert.equal(status.kind, "other-update");
  assert.match(status.label, /\/opt\/dsh\/bin\/dsh/);
  assert.match(status.label, /custom harness/i);
  assert.equal(status.label.includes("managed outside npm"), false);
  assert.equal(canUpdateHarness({ custom: true, installMethod: "other" }), false);
});

test("custom with an update command can Update without a latest-version check", () => {
  const status = pickerHarnessStatus({
    custom: true,
    installed: true,
    signedIn: true,
    installMethod: "other",
    updateAvailable: false,
    harness: { update: "npm install -g ade-verify-tiny-acp" },
  });
  assert.equal(status.kind, "update");
  assert.equal(status.label, "Update");
  assert.equal(
    canUpdateHarness({ custom: true, harness: { update: "npm install -g ade-verify-tiny-acp" } }),
    true,
  );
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
