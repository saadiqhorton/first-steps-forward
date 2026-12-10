// `npm test`: runs node --test with TMPDIR/TMP/TEMP pointed at a per-run folder in this
// repo's gitignored test-tmp/ and deletes it afterwards, so fixtures, ADE data dirs and Chromium
// profiles stay in the project and never pile up in the system /tmp.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_PATTERNS = ["src/**/*.test.mjs", "scripts/**/*.test.mjs"];
const STALE_MS = 12 * 60 * 60 * 1000;
const RUN_DIR = /^[A-Za-z0-9]{6}$/;
// Linux caps a Unix socket path at 107 bytes, and Chromium puts its singleton socket at
// $TMPDIR/org.chromium.Chromium.XXXXXX/SingletonSocket. Past that it aborts on launch and
// browser tests hang instead of failing, so run folders are short and checked up front.
const MAX_SOCKET_PATH = 107;
const CHROMIUM_SOCKET = "/org.chromium.Chromium.XXXXXX/SingletonSocket";

/** @param {string} dir */
export function socketPathFits(dir) {
  return Buffer.byteLength(dir + CHROMIUM_SOCKET) <= MAX_SOCKET_PATH;
}

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function testTmpRoot(repo = REPO) {
  return path.join(repo, "test-tmp");
}

/** Create the gitignored test-tmp/ folder. Standalone scripts must use this, not os.tmpdir(). */
export function ensureTestTmp(repo = REPO) {
  const root = testTmpRoot(repo);
  mkdirSync(root, { recursive: true });
  return root;
}

/** Trace screenshots under gitignored test-tmp/. Override with ADE_TRACE_ARTIFACTS. */
export function artifactsDir(repo = REPO) {
  return process.env.ADE_TRACE_ARTIFACTS || path.join(testTmpRoot(repo), "trace-shots");
}

/** Remove run folders left by crashed runs; recent ones may belong to a concurrent run. */
export function sweepStale(root, now = Date.now(), maxAgeMs = STALE_MS) {
  let entries = [];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const name of entries) {
    if (!RUN_DIR.test(name)) continue;
    const dir = path.join(root, name);
    try {
      if (now - statSync(dir).mtimeMs > maxAgeMs) rmSync(dir, { recursive: true, force: true });
    } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- Env for the child: every temp-dir variable Node, Chromium and Windows read
  }
}

/** Env for the child: every temp-dir variable Node, Chromium and Windows read. */
export function tmpEnv(env, dir) {
  return { ...env, TMPDIR: dir, TMP: dir, TEMP: dir, GIT_CEILING_DIRECTORIES: dir };
}

/**
 * Fixtures live inside this repo, so cut them off from it: a stub package.json stops Node
 * inheriting "type": "module" (fixture server.js files are CommonJS), and the run dir is a
 * git ceiling so fixture repos never discover ADE's own .git.
 */
function isolate(root) {
  writeFileSync(path.join(root, "package.json"), "{}\n");
}

/**
 * @param {string[]} args
 * @param {{ root?: string, stdio?: "inherit" | "ignore", fits?: (dir: string) => boolean }} [options]
 */
export function runTests(
  args,
  { root = testTmpRoot(), stdio = "inherit", fits = socketPathFits } = {},
) {
  mkdirSync(root, { recursive: true });
  isolate(root);
  sweepStale(root);
  const dir = mkdtempSync(root + path.sep);
  if (!fits(dir)) {
    rmSync(dir, { recursive: true, force: true });
    process.stderr.write(
      `Test temp folder ${dir} is too long for Chromium's socket (${MAX_SOCKET_PATH} bytes). ` +
        "Move the checkout to a shorter path.\n",
    );
    return Promise.resolve(1);
  }
  const child = spawn(process.execPath, ["--test", ...(args.length ? args : DEFAULT_PATTERNS)], {
    stdio,
    env: tmpEnv(process.env, dir),
  });
  return new Promise((resolve) => {
    child.on("exit", (code, signal) => {
      rmSync(dir, { recursive: true, force: true });
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Ctrl+C reaches the child through the process group; wait for it, then clean up.
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {});
  process.exitCode = await runTests(process.argv.slice(2));
}
