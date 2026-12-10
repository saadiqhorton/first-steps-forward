#!/usr/bin/env node
/**
 * Fail when tests or scripts hard-code host scratch paths outside this repo.
 *
 * Scratch belongs under gitignored test-tmp/ (see ensureTestTmp / artifactsDir).
 * Evidence: PR #7 moved agent-traces off /opt/cursor/artifacts and os.tmpdir();
 * agent-picker and custom-acp still pointed at /opt/cursor until this check.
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

/** Host Cursor artifact dir — never commit a dependency on it. */
export const OPT_CURSOR = /\/opt\/cursor\b/;

/**
 * @param {string} repo
 * @returns {string[]}
 */
export function listScanFiles(repo = REPO) {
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
      if (!/\.(mjs|cjs|js|ts|tsx|md)$/.test(name)) continue;
      // This checker and its tests mention the banned path on purpose.
      if (name === "check-repo-scratch.mjs" || name === "check-repo-scratch.test.mjs") continue;
      out.push(full);
    }
  }
  for (const top of ["src", "scripts", "bin", ".agents", ".cursor"]) {
    walk(path.join(repo, top));
  }
  return out.sort();
}

/**
 * @param {string} text
 * @param {string} rel
 */
export function findRepoScratchProblems(text, rel) {
  /** @type {{ rel: string, line: number, message: string }[]} */
  const errors = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (OPT_CURSOR.test(lines[i])) {
      errors.push({
        rel,
        line: i + 1,
        message: `${rel}:${i + 1}: hard-coded /opt/cursor path — use artifactsDir() / ensureTestTmp() under test-tmp/`,
      });
    }
  }
  return errors;
}

/**
 * @param {string} [repo]
 */
export function auditRepoScratch(repo = REPO) {
  /** @type {{ rel: string, line: number, message: string }[]} */
  const errors = [];
  for (const file of listScanFiles(repo)) {
    const rel = path.relative(repo, file).split(path.sep).join("/");
    errors.push(...findRepoScratchProblems(readFileSync(file, "utf8"), rel));
  }
  return errors;
}

function main() {
  const errors = auditRepoScratch(REPO);
  if (errors.length) {
    console.error(`repo-scratch: ${errors.length} finding(s)`);
    for (const e of errors) console.error(e.message);
    process.exit(1);
  }
  console.log("repo-scratch: ok");
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
