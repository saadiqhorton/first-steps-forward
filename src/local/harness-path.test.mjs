import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import {
  applyHarnessPath,
  isSystemNpmPrefix,
  loginShellPath,
  mergeLoginPath,
  npmUserPrefix,
  userBinDirs,
} from "./harness-path.mjs";

test("Arch's /usr npm prefix is the system one; Intel Homebrew /usr/local is not", () => {
  assert.equal(isSystemNpmPrefix("/usr"), true);
  assert.equal(isSystemNpmPrefix("/usr/lib"), true);
  assert.equal(isSystemNpmPrefix("/usr/lib/node_modules"), true);
  assert.equal(isSystemNpmPrefix("/usr/local"), false);
  assert.equal(isSystemNpmPrefix("/opt/homebrew"), false);
  assert.equal(isSystemNpmPrefix("C:\\Users\\me\\AppData\\Roaming\\npm"), false);
});

test("user bin dirs cover Homebrew prefixes, Linuxbrew, bun, mise, and %APPDATA%\\npm", () => {
  const posix = userBinDirs({
    platform: "linux",
    homedir: "/home/u",
    exists: (dir) =>
      [
        "/home/u/.local/bin",
        "/home/u/.bun/bin",
        "/home/linuxbrew/.linuxbrew/bin",
        "/opt/homebrew/bin",
      ].includes(dir),
  });
  assert.deepEqual(posix, [
    "/home/u/.local/bin",
    "/home/u/.bun/bin",
    "/home/linuxbrew/.linuxbrew/bin",
    "/opt/homebrew/bin",
  ]);
  const win = path.win32;
  const windows = userBinDirs({
    platform: "win32",
    homedir: "C:\\Users\\me",
    env: { APPDATA: "C:\\Users\\me\\AppData\\Roaming" },
    exists: (dir) => dir === win.join("C:\\Users\\me\\AppData\\Roaming", "npm"),
  });
  assert.deepEqual(windows, [win.join("C:\\Users\\me\\AppData\\Roaming", "npm")]);
});

test("login-shell PATH is read with a constant argv and merged ahead of the process PATH", async () => {
  const calls = [];
  const pathValue = await loginShellPath({
    platform: "linux",
    env: { SHELL: "/bin/zsh" },
    run: async (bin, args) => {
      calls.push([bin, ...args]);
      return { code: 0, stdout: "/home/u/.local/bin:/home/u/.bun/bin:/usr/bin" };
    },
  });
  assert.deepEqual(calls, [["/bin/zsh", "-lc", 'printf %s "$PATH"']]);
  const env = { PATH: "/usr/bin" };
  mergeLoginPath(env, pathValue, { platform: "linux" });
  assert.equal(env.PATH.startsWith("/home/u/.local/bin:"), true);
  assert.match(env.PATH, /\/home\/u\/\.bun\/bin/);
  assert.equal(await loginShellPath({ platform: "win32", env: {}, run: async () => ({}) }), null);
  assert.equal(
    await loginShellPath({
      platform: "linux",
      env: { SHELL: "zsh" },
      run: async () => ({ code: 0, stdout: "/x" }),
    }),
    null,
  );
});

test("login-shell PATH is not merged when HOME is a sandbox", async () => {
  let ran = false;
  const env = { PATH: "/usr/bin", HOME: "/tmp/ade-sandbox-home" };
  await applyHarnessPath({
    platform: "linux",
    homedir: "/tmp/ade-sandbox-home",
    env,
    login: true,
    run: async () => {
      ran = true;
      return { code: 0, stdout: "/home/ubuntu/.nvm/versions/node/v22.23.4/bin:/usr/bin" };
    },
    exists: () => false,
  });
  assert.equal(ran, false);
  assert.equal(env.PATH.includes(".nvm"), false);
});

test("applyHarnessPath prepends npm-global and does not require the dir to exist yet", async () => {
  const home = os.homedir();
  const env = { PATH: "/usr/bin", HOME: home };
  await applyHarnessPath({
    platform: "linux",
    homedir: home,
    env,
    exists: () => false,
    login: false,
  });
  assert.equal(env.PATH.includes(path.join(home, ".npm-global", "bin")), true);
  assert.equal(npmUserPrefix("/home/u"), path.join("/home/u", ".npm-global"));
});

test("a sandbox HOME gets its own bin dirs but not the fixed system ones", async () => {
  const home = "/tmp/ade-sandbox-home";
  const env = { PATH: "/usr/bin", HOME: home };
  await applyHarnessPath({
    platform: "linux",
    homedir: home,
    env,
    exists: (dir) => [`${home}/.local/bin`, "/usr/local/bin", "/opt/homebrew/bin"].includes(dir),
    login: false,
  });
  const parts = env.PATH.split(":");
  assert.equal(parts.includes(`${home}/.local/bin`), true);
  assert.equal(parts.includes("/usr/local/bin"), false);
  assert.equal(parts.includes("/opt/homebrew/bin"), false);
});

test("the operator's own HOME still gets the fixed system dirs", async () => {
  const home = os.userInfo().homedir;
  const env = { PATH: "/usr/bin", HOME: home };
  await applyHarnessPath({
    platform: "linux",
    homedir: home,
    env,
    exists: (dir) => dir === "/usr/local/bin",
    login: false,
  });
  assert.equal(env.PATH.split(":").includes("/usr/local/bin"), true);
});
