import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectPacmanInstall, pacmanShadowMessage } from "./harness-arch.mjs";
import { updateCommandFor, updateSourceLabel, canUpdateInApp } from "./harness-source.mjs";
import { adapters } from "./adapters/index.mjs";
import { npmHarnessCommand } from "./harness-source.mjs";
import { runCommand } from "./spawn.mjs";

test("pacman -Qo owns a repo package; yay-owned foreign packages are aur", async () => {
  const resolved = "/usr/bin/opencode";
  const pacman = await detectPacmanInstall(resolved, {
    which: async (bin) => (bin === "pacman" ? "/usr/bin/pacman" : null),
    run: async (bin, args) => {
      assert.equal(bin, "pacman");
      if (args[0] === "-Qo")
        return { code: 0, stdout: "/usr/bin/opencode is owned by opencode 2.4.2-1\n" };
      if (args[0] === "-Qm") return { code: 1, stdout: "" };
      return { code: 1, stdout: "" };
    },
  });
  assert.deepEqual(pacman, { method: "pacman", pacmanPkg: "opencode" });

  const aur = await detectPacmanInstall("/usr/bin/claude", {
    which: async (bin) =>
      bin === "pacman" ? "/usr/bin/pacman" : bin === "yay" ? "/usr/bin/yay" : null,
    run: async (_bin, args) => {
      if (args[0] === "-Qo")
        return { code: 0, stdout: "/usr/bin/claude is owned by claude-code 2.1.0-1\n" };
      if (args[0] === "-Qm" && args[1] === "claude-code")
        return { code: 0, stdout: "claude-code 2.1.0-1" };
      return { code: 1, stdout: "" };
    },
  });
  assert.deepEqual(aur, { method: "aur", pacmanPkg: "claude-code", aurHelper: "yay" });
});

test("pacman/AUR updates never spawn sudo; they use ADE's user-level installer", () => {
  const install = { method: "pacman", path: "/usr/bin/codex", pacmanPkg: "codex" };
  const cmd = updateCommandFor(install, { ...adapters.codex, platform: "linux" });
  assert.ok(cmd);
  assert.equal(cmd[0], "npm");
  assert.equal(cmd.join(" ").includes("sudo"), false);
  assert.equal(canUpdateInApp(install, adapters.codex), true);
  assert.equal(updateSourceLabel(install, adapters.codex), "via npm (user install)");
  assert.match(
    pacmanShadowMessage(adapters.codex, install, "/home/u/.npm-global/bin/codex"),
    /does not run sudo/,
  );
  assert.match(
    pacmanShadowMessage(adapters.codex, install, "/home/u/.npm-global/bin/codex"),
    /now first on PATH/,
  );
  assert.deepEqual(
    updateCommandFor(
      { method: "aur", path: "/usr/bin/pi", pacmanPkg: "pi-coding-agent" },
      adapters.pi,
    ),
    npmHarnessCommand("@earendil-works/pi-coding-agent", { latest: true, scripts: false }),
  );
});

test("fake pacman/yay/mise binaries on PATH: detector records exact argv, never sudo", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ade-arch-bins-"));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const log = path.join(root, "argv.log");
  writeFileSync(log, "");
  writeFileSync(
    path.join(bin, "pacman"),
    `#!/bin/sh
echo "pacman $*" >> "${log}"
if [ "$1" = "-Qo" ]; then echo "$2 is owned by claude-code 2.1.0-1"; exit 0; fi
if [ "$1" = "-Qm" ]; then echo "claude-code 2.1.0-1"; exit 0; fi
exit 1
`,
  );
  writeFileSync(
    path.join(bin, "yay"),
    `#!/bin/sh
echo "yay $*" >> "${log}"
exit 0
`,
  );
  writeFileSync(
    path.join(bin, "mise"),
    `#!/bin/sh
echo "mise $*" >> "${log}"
exit 0
`,
  );
  chmodSync(path.join(bin, "pacman"), 0o755);
  chmodSync(path.join(bin, "yay"), 0o755);
  chmodSync(path.join(bin, "mise"), 0o755);
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  try {
    const which = async (name) => {
      const result = await runCommand("which", [name], { env, timeout: 3000 });
      return result.code === 0 ? result.stdout.trim() : null;
    };
    const run = (name, args) => runCommand(name, args, { env, timeout: 5000 });
    const aur = await detectPacmanInstall("/usr/bin/claude", { which, run });
    assert.deepEqual(aur, { method: "aur", pacmanPkg: "claude-code", aurHelper: "yay" });
    const logged = (await import("node:fs")).readFileSync(log, "utf8");
    assert.match(logged, /pacman -Qo \/usr\/bin\/claude/);
    assert.match(logged, /pacman -Qm claude-code/);
    assert.doesNotMatch(logged, /sudo/);
    const mise = await run("mise", ["upgrade", "--global", "--no-prune", "codex"]);
    assert.equal(mise.code, 0);
    assert.match(
      (await import("node:fs")).readFileSync(log, "utf8"),
      /mise upgrade --global --no-prune codex/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
