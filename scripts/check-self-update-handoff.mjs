// Check ADE's self-update / Customize restart handoff (model in models/self-update-handoff/).
// Pins tla2tools.jar (TLA+ 1.7.4) by URL + SHA-256. Scratch lives under this
// repo's gitignored test-tmp/, never the system /tmp. Spawns java with an argv
// array (no shell). Does not import the local ADE service or bind a port, so
// `npm run self-update-handoff:check` can run without installing npm packages (CI).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { ensureTestTmp } from "./run-tests.mjs";

export const TLA_VERSION = "v1.7.4";
export const TLA_URL = `https://github.com/tlaplus/tlaplus/releases/download/${TLA_VERSION}/tla2tools.jar`;
export const TLA_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPEC_DIR = path.join(REPO, "models", "self-update-handoff");
const SPEC = path.join(SPEC_DIR, "SelfUpdateHandoff.tla");

function javaBin() {
  if (process.env.JAVA) return process.env.JAVA;
  if (process.env.JAVA_HOME)
    return path.join(
      process.env.JAVA_HOME,
      "bin",
      process.platform === "win32" ? "java.exe" : "java",
    );
  return "java";
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/** Run `bin` with an argv array. Never a shell. Never rejects on a non-zero exit. */
function runArgv(bin, args, { cwd, timeout, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer =
      timeout &&
      setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
      }, timeout);
    child.stdout?.on("data", (d) => (stdout += d));
    child.stderr?.on("data", (d) => (stderr += d));
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: error.message, timedOut: false });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr, timedOut });
    });
  });
}

export function toolPaths(repo = REPO) {
  const tmp = path.join(ensureTestTmp(repo), "self-update-handoff");
  return {
    tmp,
    jar: path.join(tmp, `tla2tools-${TLA_VERSION}.jar`),
    meta: path.join(tmp, "tlc-meta"),
  };
}

async function ensureJar(jar) {
  const ok = async () => {
    try {
      const buf = await readFile(jar);
      return sha256(buf) === TLA_SHA256;
    } catch {
      return false;
    }
  };
  if (await ok()) return;
  await mkdir(path.dirname(jar), { recursive: true });
  const partial = `${jar}.partial`;
  const signal = AbortSignal.timeout(60_000);
  const res = await fetch(TLA_URL, {
    headers: { "user-agent": "ade-check-self-update-handoff" },
    redirect: "follow",
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`Could not download ${TLA_URL}: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(partial), { signal });
  const buf = await readFile(partial);
  const got = sha256(buf);
  if (got !== TLA_SHA256) {
    await rm(partial, { force: true });
    throw new Error(`tla2tools.jar checksum mismatch: expected ${TLA_SHA256}, got ${got}`);
  }
  await rename(partial, jar);
}

async function tlc({ jar, java, config, metadir, tmp }) {
  await mkdir(metadir, { recursive: true });
  const result = await runArgv(
    java,
    [
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-workers",
      "1",
      "-metadir",
      metadir,
      "-config",
      config,
      SPEC,
    ],
    {
      cwd: SPEC_DIR,
      timeout: 120_000,
      env: { TMPDIR: tmp, TMP: tmp, TEMP: tmp },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  return { ...result, output };
}

function violated(output) {
  return /Error: Invariant \S+ is violated/.test(output) || /Error: Deadlock reached/.test(output);
}

function modelValueError(output) {
  return /Error: The exception was a java/.test(output) || /Parse Error/.test(output);
}

const PREFIX_VIOLATION = /Error: Invariant JobDoneIsTerminal is violated/;

/**
 * Pre-cc5de8e cfg must print JobDoneIsTerminal. A timeout, kill, parse error,
 * or some other invariant is not the handoff counterexample.
 * @param {{ timedOut?: boolean, output?: string, code?: number | null }} prefix
 * @returns {string | null} error message, or null if the fixture failed as required
 */
export function prefixCounterexampleError(prefix) {
  const output = prefix.output ?? "";
  const hit = PREFIX_VIOLATION.test(output);
  if (prefix.timedOut)
    return `Pre-cc5de8e fixture TLC timed out (never saw JobDoneIsTerminal):\n${output}`;
  if (modelValueError(output) && !hit)
    return `Pre-cc5de8e fixture did not run: TLC parse/runtime error:\n${output}`;
  if (!hit) return `Pre-cc5de8e fixture must violate JobDoneIsTerminal:\n${output}`;
  return null;
}

/**
 * Current cfg must pass. Pre-cc5de8e cfg must violate JobDoneIsTerminal (the
 * handoff-status race).
 * @returns {Promise<{ current: object, prefix: object }>}
 */
export async function checkSelfUpdateHandoff({ repo = REPO } = {}) {
  await stat(SPEC);
  const { jar, meta, tmp } = toolPaths(repo);
  const java = javaBin();
  const probe = await runArgv(java, ["-version"], { timeout: 10_000 });
  if (probe.code !== 0)
    throw new Error(
      `Java 11+ is required for the self-update handoff check (looked for ${java}). Install a JDK or set JAVA / JAVA_HOME.`,
    );
  await ensureJar(jar);

  const current = await tlc({
    jar,
    java,
    config: path.join(SPEC_DIR, "SelfUpdateHandoff.cfg"),
    metadir: path.join(meta, "current"),
    tmp,
  });
  if (current.code !== 0 || violated(current.output) || modelValueError(current.output)) {
    throw new Error(
      `Current self-update handoff model failed TLC (expected a clean pass):\n${current.output}`,
    );
  }

  const prefix = await tlc({
    jar,
    java,
    config: path.join(SPEC_DIR, "SelfUpdateHandoffPreFix.cfg"),
    metadir: path.join(meta, "prefix"),
    tmp,
  });
  const prefixErr = prefixCounterexampleError(prefix);
  if (prefixErr) throw new Error(prefixErr);
  return { current, prefix };
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  try {
    const { current } = await checkSelfUpdateHandoff();
    process.stdout.write(
      `self-update-handoff:check: current model passed (${current.output.match(/(\d+) states generated/)?.[0] ?? "ok"}).\n` +
        `self-update-handoff:check: pre-cc5de8e fixture failed as required (JobDoneIsTerminal violated).\n`,
    );
  } catch (error) {
    process.stderr.write(`${error?.message ?? error}\n`);
    process.exit(1);
  }
}
