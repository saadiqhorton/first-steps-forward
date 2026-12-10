#!/usr/bin/env node
/**
 * Fail when a test fakes away the failure or UI subject it claims to cover.
 *
 * 1. Synthetic stream errors: `.emit("error", …)` in tests needs
 *    `// synthetic-error: <why real I/O is impossible>` on the previous line.
 *    Prefer destroying the real writable (stdin.destroy / kill the child).
 * 2. Mocked dialog subject: a file that queries `harness-dialog` must not stub
 *    HarnessDialog (`() => null` / "Close mock"). PR #9's picker mocks hid the
 *    portaled-dialog bug until a real Composer+HarnessDialog test landed.
 *
 * Evidence: PR #13 synthetic stdin emit; PR #9 HarnessDialog mocks.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".output",
  ".pack",
  ".vinxi",
  "test-tmp",
  "artifacts",
  ".worktrees",
  ".claude",
  "cook",
  "cook-archive",
  "unslop",
]);

/** `.emit("error"` / `.emit('error'`. */
export const SYNTHETIC_EMIT = /\.emit\(\s*(['"])error\1/;

export const SYNTHETIC_COMMENT = /\/\/\s*synthetic-error:\s*\S/i;

export const HARNESS_DIALOG_QUERY = /getByTestId\(\s*(['"])harness-dialog\1\s*\)/;

export const HARNESS_DIALOG_STUB =
  /HarnessDialog\s*=\s*\(\s*\)\s*=>\s*null|Close mock|HarnessDialog\s*=\s*\(\s*\{\s*[^}]*\}\s*\)\s*=>\s*<div role="dialog"/;

/**
 * @param {string} repo
 * @returns {string[]}
 */
export function listTestFiles(repo = REPO) {
  /** @type {string[]} */
  const out = [];
  /**
   * @param {string} dir
   */
  function walk(dir) {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
      const full = path.join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.test\.(mjs|js|ts|tsx)$/.test(name) && !/\.integration\.test\.(mjs|js)$/.test(name))
        continue;
      if (!/\.(mjs|js|ts|tsx)$/.test(name)) continue;
      out.push(full);
    }
  }
  for (const top of ["src", "scripts", "desktop"]) walk(path.join(repo, top));
  return out.sort();
}

/**
 * Strip line comments for pattern checks that should ignore docs.
 * @param {string} line
 */
export function codePortion(line) {
  const block = line.indexOf("/*");
  const sliced = block >= 0 ? line.slice(0, block) : line;
  const idx = sliced.indexOf("//");
  // Keep // synthetic-error: detection separate; here we only strip trailing notes
  // after code. For emit detection we still want the code before //.
  return (idx >= 0 ? sliced.slice(0, idx) : sliced).trim();
}

/**
 * @param {string} text
 * @param {number} lineNo
 */
export function hasSyntheticComment(text, lineNo) {
  const lines = text.split(/\r?\n/);
  const line = lines[lineNo - 1] ?? "";
  if (SYNTHETIC_COMMENT.test(line)) return true;
  if (lineNo > 1 && SYNTHETIC_COMMENT.test(lines[lineNo - 2] ?? "")) return true;
  return false;
}

/**
 * @param {string} text
 * @param {string} rel
 */
export function findHonestTestProblems(text, rel) {
  /** @type {{ rel: string, line: number, kind: string, message: string }[]} */
  const errors = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const code = codePortion(lines[i]);
    if (!code) continue;
    if (SYNTHETIC_EMIT.test(code) && !hasSyntheticComment(text, i + 1)) {
      errors.push({
        rel,
        line: i + 1,
        kind: "synthetic-emit",
        message: `${rel}:${i + 1}: synthetic .emit("error") — destroy the real stream/child, or add "// synthetic-error: <why real I/O is impossible>" on the previous line`,
      });
    }
  }
  if (HARNESS_DIALOG_QUERY.test(text) && HARNESS_DIALOG_STUB.test(text)) {
    errors.push({
      rel,
      line: 1,
      kind: "mocked-dialog-subject",
      message: `${rel}: queries harness-dialog but stubs HarnessDialog — use the real dialog (PR #9 portal bug was hidden by mocks)`,
    });
  }
  return errors;
}

/**
 * @param {string} [repo]
 */
export function auditHonestTests(repo = REPO) {
  /** @type {{ rel: string, line: number, kind: string, message: string }[]} */
  const errors = [];
  for (const file of listTestFiles(repo)) {
    const rel = path.relative(repo, file).split(path.sep).join("/");
    const text = readFileSync(file, "utf8");
    errors.push(...findHonestTestProblems(text, rel));
  }
  return errors;
}

function main() {
  const errors = auditHonestTests(REPO);
  if (errors.length) {
    console.error(`honest-tests: ${errors.length} finding(s)`);
    for (const e of errors) console.error(e.message);
    process.exit(1);
  }
  console.log("honest-tests: ok");
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
