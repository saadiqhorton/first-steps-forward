#!/usr/bin/env node
/**
 * Fail on empty error handlers that hide real failures.
 *
 * - Empty stream error listeners (no-op on "error") are banned outside
 *   `src/local/stream-close-errors.mjs`. Use `ignoreSupersededStreamError`.
 * - Empty catch blocks need a preceding `// swallow: …` reason, or an entry in
 *   `scripts/swallowed-errors.baseline` (path:line\treason).
 *
 * Evidence: PR #13 copied ACP's empty stdin listener; empty catches are common.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = path.join(REPO, "scripts", "swallowed-errors.baseline");
const HELPER_REL = "src/local/stream-close-errors.mjs";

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

const SKIP_FILES = new Set(["browser-react-grab.bundle.js"]);

/** Empty stream error listener (incl. `.on?.("error", …)`). `\s` spans newlines. */
export const EMPTY_ERROR_LISTENER =
  /\.on(?:\?\.)?\(\s*(['"])error\1\s*,\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{\s*\}/g;

/** Empty catch, including `catch {\n}` across lines. */
export const EMPTY_CATCH = /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g;

/** Preceding justification for a catch. */
export const SWALLOW_COMMENT = /\/\/\s*swallow:\s*\S/i;

/**
 * Blank line and block comments so doc examples are not findings, keeping offsets.
 * @param {string} text
 */
export function blankComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

/**
 * @param {string} text
 * @param {number} index
 */
export function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * @param {string} repo
 * @returns {string[]}
 */
export function listSourceFiles(repo = REPO) {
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
      if (SKIP_FILES.has(name)) continue;
      if (!/\.(mjs|cjs|js|ts|tsx)$/.test(name)) continue;
      out.push(full);
    }
  }
  for (const top of ["src", "scripts", "bin", "desktop"]) {
    walk(path.join(repo, top));
  }
  return out.sort();
}

/**
 * Find empty error listeners and empty catches, including forms split across lines.
 * @param {string} text
 * @returns {{ kind: "error-listener" | "catch", line: number, text: string }[]}
 */
export function findSwallowedErrors(text) {
  /** @type {{ kind: "error-listener" | "catch", line: number, text: string }[]} */
  const findings = [];
  // Blank comments for listeners so doc examples are not findings. Catches use
  // the original text: a body that is only a comment is not whitespace-empty.
  const forListeners = blankComments(text);
  EMPTY_ERROR_LISTENER.lastIndex = 0;
  for (const match of forListeners.matchAll(EMPTY_ERROR_LISTENER)) {
    const start = match.index ?? 0;
    findings.push({
      kind: "error-listener",
      line: lineAt(text, start),
      text: match[0].replace(/\s+/g, " ").trim(),
    });
  }
  EMPTY_CATCH.lastIndex = 0;
  for (const match of text.matchAll(EMPTY_CATCH)) {
    const start = match.index ?? 0;
    findings.push({
      kind: "catch",
      line: lineAt(text, start),
      text: match[0].replace(/\s+/g, " ").trim(),
    });
  }
  findings.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
  return findings;
}

/**
 * @param {string} text
 * @param {number} lineNo 1-based
 */
export function hasSwallowComment(text, lineNo) {
  const lines = text.split(/\r?\n/);
  const line = lines[lineNo - 1] ?? "";
  if (SWALLOW_COMMENT.test(line)) return true;
  if (lineNo > 1 && SWALLOW_COMMENT.test(lines[lineNo - 2] ?? "")) return true;
  return false;
}

/**
 * @param {string} raw
 * @returns {Map<string, string>}
 */
export function parseBaseline(raw) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const key = line.slice(0, tab).trim();
    const reason = line.slice(tab + 1).trim();
    if (key && reason) map.set(key, reason);
  }
  return map;
}

/**
 * @param {string} [repo]
 */
export function readBaseline(repo = REPO) {
  try {
    return readFileSync(path.join(repo, "scripts", "swallowed-errors.baseline"), "utf8");
  } catch {
    return "";
  }
}

/**
 * @param {string} repo
 * @param {Map<string, string>} [baseline]
 */
export function auditSwallowedErrors(repo = REPO, baseline = parseBaseline(readBaseline(repo))) {
  /** @type {{ rel: string, line: number, kind: string, message: string }[]} */
  const errors = [];
  for (const file of listSourceFiles(repo)) {
    const rel = path.relative(repo, file).split(path.sep).join("/");
    const text = readFileSync(file, "utf8");
    for (const hit of findSwallowedErrors(text)) {
      const key = `${rel}:${hit.line}`;
      if (hit.kind === "error-listener") {
        if (rel === HELPER_REL) continue;
        errors.push({
          rel,
          line: hit.line,
          kind: hit.kind,
          message: `${key}: empty error listener — use ignoreSupersededStreamError from ${HELPER_REL} (with a reason)`,
        });
        continue;
      }
      if (hasSwallowComment(text, hit.line)) continue;
      if (baseline.has(key)) continue;
      errors.push({
        rel,
        line: hit.line,
        kind: hit.kind,
        message: `${key}: empty catch — add "// swallow: <reason>" on the previous line, or a baseline entry with a reason`,
      });
    }
  }
  return errors;
}

/**
 * Build a baseline file for every current empty catch that lacks a swallow comment.
 * @param {string} repo
 * @param {(rel: string, line: number, text: string) => string} reasonFor
 */
export function buildCatchBaseline(repo, reasonFor) {
  /** @type {string[]} */
  const rows = [
    "# path:line<TAB>reason — empty catch allowlist. Prefer // swallow: on the previous line when touching a site.",
  ];
  for (const file of listSourceFiles(repo)) {
    const rel = path.relative(repo, file).split(path.sep).join("/");
    const text = readFileSync(file, "utf8");
    for (const hit of findSwallowedErrors(text)) {
      if (hit.kind !== "catch") continue;
      if (hasSwallowComment(text, hit.line)) continue;
      rows.push(`${rel}:${hit.line}\t${reasonFor(rel, hit.line, hit.text)}`);
    }
  }
  return `${rows.join("\n")}\n`;
}

function main() {
  if (process.argv.includes("--write-baseline")) {
    const raw = buildCatchBaseline(REPO, (rel) => {
      if (rel.includes(".test.")) return "test teardown / fixture best-effort";
      if (rel.endsWith("theme.ts"))
        return "inline boot script localStorage read; failure means light theme";
      return "best-effort; replace with // swallow: when editing this site";
    });
    writeFileSync(BASELINE_PATH, raw);
    console.log(`Wrote ${BASELINE_PATH}`);
    return;
  }
  const errors = auditSwallowedErrors(REPO);
  if (errors.length) {
    console.error(`swallowed-errors: ${errors.length} finding(s)`);
    for (const e of errors) console.error(e.message);
    console.error(
      `\nEmpty error listeners: call ignoreSupersededStreamError(stream, reason) from ${HELPER_REL}.`,
    );
    console.error(
      `Empty catch: put // swallow: <reason> on the previous line, or add path:line\\treason to scripts/swallowed-errors.baseline.`,
    );
    process.exit(1);
  }
  console.log("swallowed-errors: ok");
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) main();
