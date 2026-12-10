#!/usr/bin/env node
/**
 * Fail when checks, skills, models, or tests are named after HOW they check
 * instead of WHAT they check.
 *
 * Evidence:
 * - PR #11: verify-formal / formal/ renamed to check-self-update-handoff /
 *   models/self-update-handoff/
 * - PR #12: browser-z-paint renamed to browser-layer-order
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
  "cook",
  "cook-archive",
  "unslop",
]);

/** Path / script name patterns that name the tool or technique, not the subject. */
export const BANNED_NAME_PATTERNS = [
  {
    re: /verify-formal/i,
    message: 'name the subject (e.g. check-self-update-handoff), not "formal"',
  },
  {
    re: /self-update-formal/i,
    message: 'name the handoff (verify-ade-self-update-handoff), not "formal"',
  },
  {
    re: /(^|\/)formal\//i,
    message: "put models under models/<subject>/, not formal/",
  },
  {
    re: /z-paint/i,
    message: "name what is checked (e.g. browser-layer-order), not the CSS property",
  },
  {
    re: /AdeSelfUpdateHandoff/i,
    message: "use SelfUpdateHandoff (subject first), not Ade-prefixed formal names",
  },
];

/**
 * @param {string} repo
 * @returns {string[]}
 */
export function listNamedPaths(repo = REPO) {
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
      if (SKIP_DIRS.has(name)) continue;
      if (name === ".git") continue;
      const full = path.join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      const rel = path.relative(repo, full).split(path.sep).join("/");
      out.push(rel);
      if (st.isDirectory()) walk(full);
    }
  }
  for (const top of [
    "src",
    "scripts",
    "models",
    "formal",
    ".agents",
    ".cursor",
    "bin",
    "desktop",
  ]) {
    const full = path.join(repo, top);
    try {
      if (statSync(full).isDirectory()) walk(full);
    } catch {
      /* optional top-level */
    }
  }
  return out.sort();
}

/**
 * @param {string} name
 * @returns {{ re: RegExp, message: string } | null}
 */
export function bannedNameMatch(name) {
  for (const rule of BANNED_NAME_PATTERNS) {
    if (rule.re.test(name)) return rule;
  }
  return null;
}

/**
 * @param {string} [repo]
 */
export function auditSubjectNames(repo = REPO) {
  /** @type {{ name: string, message: string }[]} */
  const errors = [];
  for (const rel of listNamedPaths(repo)) {
    const hit = bannedNameMatch(rel);
    if (hit) errors.push({ name: rel, message: `${rel}: ${hit.message}` });
  }
  try {
    const pkg = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
    for (const script of Object.keys(pkg.scripts ?? {})) {
      const hit = bannedNameMatch(script);
      if (hit)
        errors.push({ name: script, message: `package.json scripts.${script}: ${hit.message}` });
    }
  } catch {
    /* no package.json in fixture */
  }
  return errors;
}

function main() {
  const errors = auditSubjectNames(REPO);
  if (errors.length) {
    console.error(`subject-names: ${errors.length} finding(s)`);
    for (const e of errors) console.error(e.message);
    process.exit(1);
  }
  console.log("subject-names: ok");
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
