import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { adapters } from "./adapters/index.mjs";
import {
  canUpdateInApp,
  detectInstallSource,
  installCommandFor,
  manualUpdateMessage,
  npmHarnessCommand,
  permissionHintFromOutput,
  selfUpdateCommand,
  updateCommandFor,
  updateSourceLabel,
  windowsOfficialCommand,
} from "./harness-source.mjs";

const skipWin = process.platform === "win32" ? "POSIX fake bins" : false;

function tempHome() {
  const home = mkdtempSync(path.join(os.tmpdir(), "ade-harness-source-"));
  return {
    home,
    done() {
      rmSync(home, { recursive: true, force: true });
    },
  };
}

function writeExec(file, body = "#!/bin/sh\necho 1.0.0\n") {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
  chmodSync(file, 0o755);
}

function npmLayout(root, pkg, relBin) {
  const pkgDir = path.join(root, ...pkg.split("/"));
  const bin = path.join(pkgDir, relBin);
  writeExec(bin);
  return { pkgDir, bin };
}

function depsFor({ whichPath, resolved, npmRoot, homedir, platform, readFile }) {
  return {
    platform: platform ?? process.platform,
    homedir,
    which: async () => whichPath,
    realpath: async () => resolved ?? whichPath,
    npmRoot: async () => npmRoot ?? "/unrelated/node_modules",
    ...(readFile ? { readFile } : {}),
  };
}

test("Homebrew Node npm global is npm even when ADE's npm root is nvm", async () => {
  const brewRoot = "/opt/homebrew/lib/node_modules";
  const nvmRoot = "/home/u/.nvm/versions/node/v24/lib/node_modules";
  const resolved = `${brewRoot}/@openai/codex/bin/codex.js`;
  const found = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: "/opt/homebrew/bin/codex",
      resolved,
      npmRoot: nvmRoot,
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(found.method, "npm");
  assert.equal(found.pkg, "@openai/codex");
  assert.equal(found.npmPrefix, "/opt/homebrew");
  assert.deepEqual(updateCommandFor(found, adapters.codex), [
    "npm",
    [
      "install",
      "-g",
      "--prefix",
      "/opt/homebrew",
      "--ignore-scripts=false",
      "@openai/codex@latest",
    ],
  ]);
});

test("nvm and fnm layouts are npm and omit --prefix when they match npm root", async () => {
  const nvmRoot = "/home/u/.nvm/versions/node/v24/lib/node_modules";
  const nvm = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: "/home/u/.nvm/versions/node/v24/bin/codex",
      resolved: `${nvmRoot}/@openai/codex/bin/codex.js`,
      npmRoot: nvmRoot,
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(nvm.method, "npm");
  assert.equal(nvm.npmPrefix, undefined);
  assert.deepEqual(updateCommandFor(nvm, adapters.codex), [
    "npm",
    ["install", "-g", "--ignore-scripts=false", "@openai/codex@latest"],
  ]);

  const fnmRoot = "/home/u/.local/share/fnm/node-versions/v24/installation/lib/node_modules";
  const fnm = await detectInstallSource(
    adapters.pi,
    depsFor({
      whichPath: "/home/u/.local/share/fnm/node-versions/v24/installation/bin/pi",
      resolved: `${fnmRoot}/@earendil-works/pi-coding-agent/bin/pi`,
      npmRoot: "/opt/homebrew/lib/node_modules",
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(fnm.method, "npm");
  assert.equal(fnm.pkg, "@earendil-works/pi-coding-agent");
  assert.equal(fnm.npmPrefix, "/home/u/.local/share/fnm/node-versions/v24/installation");
});

test("Volta, bun, pnpm, and yarn globals map onto their own update argv", async () => {
  const home = "/home/u";
  const volta = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: `${home}/.volta/bin/codex`,
      resolved: `${home}/.volta/tools/image/node/24.0.0/lib/node_modules/@openai/codex/bin/codex.js`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(volta.method, "volta");
  assert.deepEqual(updateCommandFor(volta, adapters.codex), [
    "volta",
    ["install", "@openai/codex@latest"],
  ]);

  const bun = await detectInstallSource(
    adapters.opencode,
    depsFor({
      whichPath: `${home}/.bun/bin/opencode`,
      resolved: `${home}/.bun/install/global/node_modules/@opencode/cli/bin/opencode`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(bun.method, "bun");
  assert.deepEqual(updateCommandFor(bun, adapters.opencode), ["opencode", ["upgrade"]]);

  const pnpm = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: `${home}/.local/share/pnpm/codex`,
      resolved: `${home}/.local/share/pnpm/global/5/node_modules/@openai/codex/bin/codex.js`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(pnpm.method, "pnpm");
  assert.deepEqual(updateCommandFor(pnpm, adapters.codex), [
    "pnpm",
    ["add", "-g", "@openai/codex@latest"],
  ]);

  const yarn = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: `${home}/.yarn/bin/codex`,
      resolved: `${home}/.config/yarn/global/node_modules/@openai/codex/bin/codex.js`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(yarn.method, "yarn");
  assert.deepEqual(updateCommandFor(yarn, adapters.codex), [
    "yarn",
    ["global", "add", "@openai/codex@latest"],
  ]);
});

test("Claude native, OpenCode curl, and Pi managed layouts use vendor self-update", async () => {
  const home = "/home/u";
  const claude = await detectInstallSource(
    adapters.claude,
    depsFor({
      whichPath: `${home}/.local/bin/claude`,
      resolved: `${home}/.local/share/claude/versions/2.0.55/claude`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(claude.method, "native");
  assert.deepEqual(updateCommandFor(claude, adapters.claude), ["claude", ["update"]]);

  const opencode = await detectInstallSource(
    adapters.opencode,
    depsFor({
      whichPath: `${home}/.opencode/bin/opencode`,
      resolved: `${home}/.opencode/bin/opencode`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(opencode.method, "native");
  assert.deepEqual(updateCommandFor(opencode, adapters.opencode), ["opencode", ["upgrade"]]);

  const pi = await detectInstallSource(
    adapters.pi,
    depsFor({
      whichPath: `${home}/.pi/bin/pi`,
      resolved: `${home}/.pi/agent/pi`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(pi.method, "native");
  assert.deepEqual(updateCommandFor(pi, adapters.pi), ["pi", ["update"]]);
});

test("cargo, pipx, uv, winget, and scoop map onto their upgrade argv", async () => {
  const home = "/home/u";
  const agent = { id: "custom-x", bin: "myacp", name: "X", harness: { pkg: "" } };
  const cargo = await detectInstallSource(
    agent,
    depsFor({
      whichPath: `${home}/.cargo/bin/myacp`,
      resolved: `${home}/.cargo/bin/myacp`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(cargo.method, "cargo");
  assert.deepEqual(updateCommandFor(cargo, agent), ["cargo", ["install", "--force", "myacp"]]);

  const pipx = await detectInstallSource(
    agent,
    depsFor({
      whichPath: `${home}/.local/bin/myacp`,
      resolved: `${home}/.local/pipx/venvs/myacp/bin/myacp`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(pipx.method, "pipx");
  assert.deepEqual(updateCommandFor(pipx, agent), ["pipx", ["upgrade", "myacp"]]);

  const uv = await detectInstallSource(
    agent,
    depsFor({
      whichPath: `${home}/.local/bin/myacp`,
      resolved: `${home}/.local/share/uv/tools/myacp/bin/myacp`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(uv.method, "uv");
  assert.deepEqual(updateCommandFor(uv, agent), ["uv", ["tool", "upgrade", "myacp"]]);

  const win = path.win32;
  const user = "C:\\Users\\me";
  const winget = await detectInstallSource(
    { id: "custom-x", bin: "myacp", name: "X", harness: { pkg: "" } },
    {
      platform: "win32",
      homedir: user,
      which: async () =>
        win.join(user, "AppData", "Local", "Microsoft", "WindowsApps", "myacp.exe"),
      realpath: async (p) => p,
      npmRoot: async () => win.join(user, "AppData", "Roaming", "nvm", "node_modules"),
    },
  );
  assert.equal(winget.method, "winget");
  assert.deepEqual(updateCommandFor(winget, agent), [
    "winget",
    ["upgrade", "--disable-interactivity", "--name", "myacp"],
  ]);

  const scoopPath = win.join(user, "scoop", "apps", "myacp", "current", "myacp.exe");
  const scoop = await detectInstallSource(agent, {
    platform: "win32",
    homedir: user,
    which: async () => scoopPath,
    realpath: async () => scoopPath,
    npmRoot: async () => win.join("C:\\", "nowhere", "node_modules"),
  });
  assert.equal(scoop.method, "scoop");
  assert.deepEqual(updateCommandFor(scoop, agent), ["scoop", ["update", "myacp"]]);
});

test("Windows %APPDATA%\\npm shim is npm even when ADE's npm root is elsewhere", async () => {
  const win = path.win32;
  const user = "C:\\Users\\me";
  const prefix = win.join(user, "AppData", "Roaming", "npm");
  const shim = win.join(prefix, "codex.cmd");
  const found = await detectInstallSource(adapters.codex, {
    platform: "win32",
    homedir: user,
    which: async () => shim,
    realpath: async () => shim,
    npmRoot: async () => win.join(user, "AppData", "Roaming", "nvm", "v24", "node_modules"),
    readFile: async () => "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js",
  });
  assert.equal(found.method, "npm");
  assert.equal(found.pkg, "@openai/codex");
  assert.equal(found.npmPrefix, prefix);
});

test("an unknowable Codex path uses ADE's official npm installer", async () => {
  const found = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: "/opt/codex/bin/codex",
      resolved: "/opt/codex/bin/codex",
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(found.method, "other");
  assert.equal(found.path, "/opt/codex/bin/codex");
  assert.equal(canUpdateInApp(found, adapters.codex), true);
  assert.deepEqual(
    updateCommandFor(found, adapters.codex),
    npmHarnessCommand("@openai/codex", { latest: true }),
  );
  assert.equal(updateSourceLabel(found, adapters.codex), "via npm");
});

test("Pi at an unknown PATH still self-updates", async () => {
  const found = await detectInstallSource(
    adapters.pi,
    depsFor({
      whichPath: "/opt/pi/bin/pi",
      resolved: "/opt/pi/bin/pi",
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  // Still `other` here so Homebrew/mise/pacman can claim ownership first.
  assert.equal(found.method, "other");
  assert.deepEqual(updateCommandFor(found, adapters.pi), ["pi", ["update"]]);
  assert.equal(canUpdateInApp(found, adapters.pi), true);
  assert.equal(updateSourceLabel(found, adapters.pi), "self-update");
});

test("an explicit executable that is gone is missing so Install can run", async () => {
  const found = await detectInstallSource(
    { bin: "/opt/gone/ade-tiny-acp", customAcp: { installArgv: ["npm", "install", "-g", "x"] } },
    {
      which: async () => null,
      realpath: async () => {
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
      access: async () => {
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
      platform: "linux",
      homedir: "/home/u",
    },
  );
  assert.equal(found.method, "missing");
});

test("every built-in harness has a runnable install and update even when the source is unknown", () => {
  for (const adapter of Object.values(adapters)) {
    if (adapter.custom) continue;
    const other = { method: "other", path: `/opt/${adapter.bin}/bin/${adapter.bin}` };
    const missing = { method: "missing" };
    const install = installCommandFor(missing, adapter);
    const update = updateCommandFor(other, adapter);
    assert.ok(install, `${adapter.id} must install`);
    assert.equal(typeof install[0], "string", `${adapter.id} install executable`);
    assert.ok(Array.isArray(install[1]), `${adapter.id} install argv`);
    assert.ok(update, `${adapter.id} must update`);
    assert.equal(typeof update[0], "string", `${adapter.id} update executable`);
    assert.ok(Array.isArray(update[1]), `${adapter.id} update argv`);
    assert.equal(canUpdateInApp(other, adapter), true, `${adapter.id} other is updatable`);
    assert.ok(updateSourceLabel(other, adapter), `${adapter.id} names the updater`);
  }
});

test("mise shims and installs/ map onto mise; Windows official installers are constant argv", async () => {
  const home = "/home/u";
  const shim = await detectInstallSource(
    adapters.codex,
    depsFor({
      whichPath: `${home}/.local/share/mise/shims/codex`,
      resolved: `${home}/.local/share/mise/installs/codex/0.1.0/bin/codex`,
      homedir: home,
      platform: "linux",
    }),
  );
  assert.equal(shim.method, "mise");
  assert.equal(shim.miseTool, "codex");

  const win = path.win32;
  const user = "C:\\Users\\me";
  const winMise = await detectInstallSource(adapters.claude, {
    platform: "win32",
    homedir: user,
    which: async () => win.join(user, "AppData", "Local", "mise", "shims", "claude.exe"),
    realpath: async (p) => p,
    npmRoot: async () => null,
  });
  assert.equal(winMise.method, "mise");

  const live = { ...adapters.codex, platform: "win32" };
  assert.deepEqual(installCommandFor({ method: "missing" }, live), windowsOfficialCommand("codex"));
});

test("custom ACP overrides win detection and missing install uses the override", async () => {
  const agent = {
    id: "custom-dsh",
    bin: "dsh",
    name: "DeepSeek",
    harness: { pkg: "" },
    customAcp: {
      installArgv: ["uv", "tool", "install", "dsh"],
      updateArgv: ["uv", "tool", "upgrade", "dsh"],
      versionArgv: ["dsh", "--version"],
      npmPkg: "",
    },
  };
  const missing = await detectInstallSource(agent, {
    platform: "linux",
    homedir: "/home/u",
    which: async () => null,
    realpath: async () => {
      throw new Error("missing");
    },
    npmRoot: async () => null,
  });
  assert.equal(missing.method, "missing");
  assert.deepEqual(installCommandFor(missing, agent), ["uv", ["tool", "install", "dsh"]]);

  const other = await detectInstallSource(
    agent,
    depsFor({
      whichPath: "/opt/dsh/bin/dsh",
      resolved: "/opt/dsh/bin/dsh",
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(other.method, "other");
  assert.equal(canUpdateInApp(other, agent), true);
  assert.deepEqual(updateCommandFor(other, agent), ["uv", ["tool", "upgrade", "dsh"]]);
  assert.equal(updateSourceLabel(other, agent), "via override");
});

test("a custom harness with no source and no override stays manual", async () => {
  const agent = { id: "custom-dsh", bin: "dsh", name: "DeepSeek", custom: true, harness: {} };
  const other = await detectInstallSource(
    agent,
    depsFor({
      whichPath: "/opt/dsh/bin/dsh",
      resolved: "/opt/dsh/bin/dsh",
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(other.method, "other");
  assert.equal(canUpdateInApp(other, agent), false);
  assert.equal(updateCommandFor(other, agent), null);
  assert.match(manualUpdateMessage(other, agent), /custom harness/i);
  assert.match(manualUpdateMessage(other, agent), /update command \(argv\)/i);
});

test("npmHarnessCommand passes an absolute prefix as its own argv item", () => {
  assert.deepEqual(npmHarnessCommand("@openai/codex", { latest: true, prefix: "/opt/homebrew" }), [
    "npm",
    [
      "install",
      "-g",
      "--prefix",
      "/opt/homebrew",
      "--ignore-scripts=false",
      "@openai/codex@latest",
    ],
  ]);
  assert.equal(npmHarnessCommand("@openai/codex", { prefix: "-e" }), null);
});

test("permission hint fires on EACCES and not on a generic failure", () => {
  assert.match(
    permissionHintFromOutput("npm ERR! code EACCES\nnpm ERR! mkdir"),
    /permission denied/i,
  );
  assert.equal(permissionHintFromOutput("npm ERR! 404 Not Found"), null);
});

test("self-update argv is preferred for Claude even on an npm tree", async () => {
  const npmRoot = "/home/u/.nvm/versions/node/v24/lib/node_modules";
  const found = await detectInstallSource(
    adapters.claude,
    depsFor({
      whichPath: "/home/u/.nvm/versions/node/v24/bin/claude",
      resolved: `${npmRoot}/@anthropic-ai/claude-code/cli.js`,
      npmRoot,
      homedir: "/home/u",
      platform: "linux",
    }),
  );
  assert.equal(found.method, "npm");
  assert.deepEqual(selfUpdateCommand(adapters.claude), ["claude", ["update"]]);
  assert.deepEqual(updateCommandFor(found, adapters.claude), ["claude", ["update"]]);
});

test(
  "fake binaries on a remapped HOME are classified without touching ~/.ade",
  { skip: skipWin },
  async (t) => {
    const { home, done } = tempHome();
    const prev = {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      PATH: process.env.PATH,
    };
    t.after(() => {
      process.env.HOME = prev.HOME;
      process.env.USERPROFILE = prev.USERPROFILE;
      process.env.PATH = prev.PATH;
      done();
    });
    process.env.HOME = home;
    process.env.USERPROFILE = home;

    const nvmRoot = path.join(home, ".nvm", "versions", "node", "v24", "lib", "node_modules");
    const { bin: nvmCodex } = npmLayout(nvmRoot, "@openai/codex", "bin/codex.js");
    const nvmShim = path.join(home, ".nvm", "versions", "node", "v24", "bin", "codex");
    mkdirSync(path.dirname(nvmShim), { recursive: true });
    symlinkSync(nvmCodex, nvmShim);

    const claude = path.join(home, ".local", "share", "claude", "versions", "2.0.0", "claude");
    writeExec(claude);
    const claudeShim = path.join(home, ".local", "bin", "claude");
    mkdirSync(path.dirname(claudeShim), { recursive: true });
    symlinkSync(claude, claudeShim);

    const opencode = path.join(home, ".opencode", "bin", "opencode");
    writeExec(opencode);

    const bunPkg = path.join(
      home,
      ".bun",
      "install",
      "global",
      "node_modules",
      "@opencode",
      "cli",
      "bin",
      "opencode",
    );
    writeExec(bunPkg);
    const bunShim = path.join(home, ".bun", "bin", "opencode-bun");
    mkdirSync(path.dirname(bunShim), { recursive: true });
    symlinkSync(bunPkg, bunShim);

    const cargo = path.join(home, ".cargo", "bin", "myacp");
    writeExec(cargo);

    process.env.PATH = `${path.dirname(nvmShim)}${path.delimiter}${path.dirname(claudeShim)}${path.delimiter}${path.dirname(opencode)}${path.delimiter}${path.dirname(bunShim)}${path.delimiter}${path.dirname(cargo)}${path.delimiter}${prev.PATH}`;

    const which = async (bin) => {
      const map = {
        codex: nvmShim,
        claude: claudeShim,
        opencode,
        myacp: cargo,
        "opencode-bun": bunShim,
      };
      return map[bin] ?? null;
    };
    const realpath = async (p) => (await import("node:fs/promises")).realpath(p);
    const shared = {
      which,
      realpath,
      npmRoot: async () => path.join(home, "other-node", "lib", "node_modules"),
      homedir: home,
    };

    const npm = await detectInstallSource(adapters.codex, shared);
    assert.equal(npm.method, "npm");
    assert.equal(npm.pkg, "@openai/codex");
    assert.ok(npm.npmPrefix?.startsWith(home));

    const nativeClaude = await detectInstallSource(adapters.claude, shared);
    assert.equal(nativeClaude.method, "native");

    const nativeOpen = await detectInstallSource(adapters.opencode, shared);
    assert.equal(nativeOpen.method, "native");

    const bun = await detectInstallSource({ ...adapters.opencode, bin: "opencode-bun" }, shared);
    assert.equal(bun.method, "bun");

    const crate = await detectInstallSource(
      { id: "custom-x", bin: "myacp", harness: { pkg: "" } },
      shared,
    );
    assert.equal(crate.method, "cargo");
  },
);
