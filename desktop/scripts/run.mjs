// Runs one desktop tool (electron-vite, eslint, tsc, node --test, playwright) with the
// caches pointed inside this repo, so nothing lands in ~/.cache:
//   electron_config_cache   Electron's binary download (read by electron/install.js)
//   ELECTRON_CACHE          @electron/get's cache (electron-builder's Electron zip)
//   ELECTRON_BUILDER_CACHE  electron-builder's tool downloads
// With --test-tmp, TMPDIR/TMP/TEMP point at a short per-run folder in the repo's
// gitignored test-tmp/ (Chromium's socket path limit is 107 bytes), deleted afterwards.
import { spawn } from "cross-spawn";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = path.dirname(DESKTOP);
const CACHE = path.join(DESKTOP, ".cache");

const args = process.argv.slice(2);
const useTestTmp = args[0] === "--test-tmp";
if (useTestTmp) args.shift();
const [command, ...rest] = args;
if (!command) {
  console.error("usage: node scripts/run.mjs [--test-tmp] <command> [args...]");
  process.exit(2);
}

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
const env = {
  ...process.env,
  [pathKey]: [path.join(DESKTOP, "node_modules", ".bin"), process.env[pathKey]]
    .filter(Boolean)
    .join(path.delimiter),
  electron_config_cache: path.join(CACHE, "electron"),
  ELECTRON_CACHE: path.join(CACHE, "electron"),
  ELECTRON_BUILDER_CACHE: path.join(CACHE, "electron-builder"),
};

let tmp = null;
if (useTestTmp) {
  const root = path.join(REPO, "test-tmp");
  mkdirSync(root, { recursive: true });
  tmp = mkdtempSync(path.join(root, "d"));
  Object.assign(env, { TMPDIR: tmp, TMP: tmp, TEMP: tmp, ADE_DESKTOP_TEST_TMP: tmp });
}

const child = spawn(command, rest, { stdio: "inherit", env, cwd: DESKTOP });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {});
child.on("error", (error) => {
  console.error(`${command}: ${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  process.exitCode = code ?? (signal ? 1 : 0);
});
