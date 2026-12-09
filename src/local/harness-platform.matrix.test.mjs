import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { adapters } from "./adapters/index.mjs";
import { brewUpdateCommand } from "./harness-brew.mjs";
import { miseUpdateCommand } from "./harness.mjs";
import {
  canUpdateInApp,
  installCommandFor,
  updateCommandFor,
  updateSourceLabel,
  windowsOfficialCommand,
} from "./harness-source.mjs";

const BUILTINS = Object.values(adapters).filter((agent) => !agent.custom);
const PLATFORMS = ["linux", "darwin", "win32"];

test("every built-in installs when missing on linux, darwin, and win32", () => {
  for (const platform of PLATFORMS) {
    for (const agent of BUILTINS) {
      const live = { ...agent, platform };
      const command = installCommandFor({ method: "missing", platform }, live);
      assert.ok(command, `${agent.id} ${platform} missing install`);
      assert.equal(typeof command[0], "string");
      assert.ok(Array.isArray(command[1]));
      assert.equal(
        command.join(" ").includes("sudo"),
        false,
        `${agent.id} ${platform} install never uses sudo`,
      );
      if (platform === "win32") {
        const native = windowsOfficialCommand(agent.id, "install");
        if (native)
          assert.deepEqual(command, native, `${agent.id} win32 uses the native installer`);
      } else {
        assert.equal(command[0], "npm", `${agent.id} ${platform} official install is npm`);
      }
    }
  }
});

test("npm, native self-update, and user-prefix EACCES fallback use the matching argv", () => {
  const userPrefix = "/home/u/.npm-global";
  const selfAgents = new Set(["claude", "opencode", "pi"]);
  for (const agent of BUILTINS) {
    const fromNpm = updateCommandFor(
      { method: "npm", pkg: agent.harness.pkg, npmPrefix: "/usr" },
      { ...agent, platform: "linux", userNpmPrefix: userPrefix },
    );
    if (selfAgents.has(agent.id)) {
      assert.equal(fromNpm[0], agent.bin, `${agent.id} prefers vendor self-update over npm`);
    } else {
      assert.equal(fromNpm[0], "npm");
      assert.ok(fromNpm[1].includes("--prefix"));
      assert.ok(fromNpm[1].includes(userPrefix));
    }

    const unwritable = updateCommandFor(
      { method: "npm", pkg: agent.harness.pkg, npmPrefix: "/home/u/locked-prefix" },
      { ...agent, platform: "linux", userNpmPrefix: userPrefix },
    );
    if (!selfAgents.has(agent.id)) {
      assert.ok(
        unwritable[1].includes(userPrefix),
        `${agent.id} leaves a root prefix for ~/.npm-global`,
      );
    }

    const self = updateCommandFor({ method: "native", path: `/opt/${agent.bin}` }, agent);
    assert.ok(self);
    if (agent.id === "claude") assert.deepEqual(self, ["claude", ["update"]]);
    if (agent.id === "opencode") assert.deepEqual(self, ["opencode", ["upgrade"]]);
    if (agent.id === "pi") assert.deepEqual(self, ["pi", ["update"]]);
    if (agent.id === "codex") {
      assert.equal(self[0], "npm");
      assert.ok(self[1].includes("@openai/codex@latest"));
    }
    assert.equal(canUpdateInApp({ method: "native" }, agent), true);
    assert.ok(updateSourceLabel({ method: "npm", pkg: agent.harness.pkg }, agent));
  }
});

test("Homebrew, mise, winget, scoop, pacman, and AUR argv (verified by argv test only, not live)", () => {
  const codex = adapters.codex;
  assert.deepEqual(brewUpdateCommand({ kind: "cask", name: "codex" }), [
    "brew",
    ["upgrade", "--cask", "codex"],
  ]);
  assert.deepEqual(brewUpdateCommand({ kind: "formula", name: "opencode" }), [
    "brew",
    ["upgrade", "--formula", "opencode"],
  ]);
  assert.deepEqual(miseUpdateCommand(codex, "codex"), [
    "mise",
    ["upgrade", "--global", "--no-prune", "codex"],
  ]);
  assert.equal(miseUpdateCommand(codex, "node"), null);

  const winget = updateCommandFor(
    {
      method: "winget",
      path: "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\myacp.exe",
      toolName: "myacp",
    },
    { id: "custom-x", bin: "myacp", harness: { pkg: "" } },
  );
  assert.deepEqual(winget, ["winget", ["upgrade", "--disable-interactivity", "--name", "myacp"]]);

  const scoop = updateCommandFor(
    {
      method: "scoop",
      path: "C:\\Users\\me\\scoop\\apps\\myacp\\current\\myacp.exe",
      toolName: "myacp",
    },
    { id: "custom-x", bin: "myacp", harness: { pkg: "" } },
  );
  assert.deepEqual(scoop, ["scoop", ["update", "myacp"]]);

  for (const method of ["pacman", "aur"]) {
    const command = updateCommandFor(
      { method, path: "/usr/bin/codex", pacmanPkg: "codex" },
      { ...codex, platform: "linux", userNpmPrefix: "/home/u/.npm-global" },
    );
    assert.equal(command[0], "npm");
    assert.equal(command.join(" ").includes("sudo"), false);
    assert.ok(command[1].includes("--prefix"));
    assert.equal(updateSourceLabel({ method }, codex), "via npm (user install)");
    assert.equal(canUpdateInApp({ method }, codex), true);
  }

  assert.deepEqual(windowsOfficialCommand("opencode", "install"), [
    "winget",
    [
      "install",
      "--id",
      "Anomaly.OpenCode",
      "--exact",
      "--accept-package-agreements",
      "--accept-source-agreements",
      "--disable-interactivity",
    ],
  ]);
  assert.deepEqual(windowsOfficialCommand("opencode", "update"), [
    "winget",
    ["upgrade", "--id", "Anomaly.OpenCode", "--exact", "--disable-interactivity"],
  ]);
  assert.equal(windowsOfficialCommand("codex")[0], "powershell.exe");
  assert.ok(
    windowsOfficialCommand("codex")[1].includes("irm https://chatgpt.com/codex/install.ps1 | iex"),
  );
  assert.ok(
    windowsOfficialCommand("claude")[1].includes("irm https://claude.ai/install.ps1 | iex"),
  );
  assert.ok(windowsOfficialCommand("pi")[1].includes("irm https://pi.dev/install.ps1 | iex"));
  void path;
});
