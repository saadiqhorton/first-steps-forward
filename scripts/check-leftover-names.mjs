// The rename's final gate: nothing tracked may still carry the old product name
// (ADE) — not a path, not a file's contents. Two checks, both from the rebrand
// plan: a content scan and a path scan, over the same `git ls-files` list, so
// the gate needs only git and node and finds exactly what the repo holds. A hit
// exits 1 and prints file:line: text.
//
// Two kinds of line stay old on purpose and are listed, one reason each, in
// scripts/leftover-names.allowlist.json: the tests and fixtures that prove the
// removed name is refused, and this gate with its allowlist, which necessarily
// spell the name. The script prints every entry it skipped; an entry that no
// longer matches anything fails, so the list cannot rot.
//
// `--root <dir>` points both checks at another checkout (tests use it).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The plan's content check: case-insensitive, every tracked file, no lockfile. */
export const CONTENT_PATTERN = "\\bade\\b|ADE_|\\.ade";
/** Lockfiles name published packages, which the plan's content check leaves out. */
export const CONTENT_SKIP = /(^|\/)package-lock\.json$/;

/**
 * The plan's path check, verbatim: a folder, file or name part that is `ade`
 * (any case), or an `Ade`/`ade` word start.
 */
export const PATH_PATTERNS = [
  /(^|[/._-])ade([/._-]|$)/i,
  /(^|[/._-])Ade[A-Z]/,
  /(^|[/._-])ade[A-Z]/,
];

export const ALLOWLIST_FILE = "scripts/leftover-names.allowlist.json";

/**
 * @typedef {{ file: string, pattern?: string, reason: string }} AllowlistEntry
 * @typedef {{ file: string, line: number, text: string }} Hit
 */

/** @param {string} root @returns {string[]} every tracked path, `/` separated. */
export function trackedFiles(root) {
  return run("git", ["ls-files", "-z"], root).split("\0").filter(Boolean);
}

/**
 * @param {string} root
 * @returns {Hit[]} every line of every tracked text file that matches CONTENT_PATTERN.
 */
export function scanContent(root) {
  const pattern = new RegExp(CONTENT_PATTERN, "i");
  /** @type {Hit[]} */
  const hits = [];
  for (const file of trackedFiles(root)) {
    if (CONTENT_SKIP.test(file)) continue;
    let bytes;
    try {
      bytes = readFileSync(path.join(root, file));
    } catch {
      continue;
    }
    // Binary files (a NUL byte early on) are not prose, so they are not scanned.
    if (bytes.subarray(0, 8000).includes(0)) continue;
    const lines = bytes.toString("utf8").split(/\r?\n/);
    for (const [index, text] of lines.entries()) {
      if (pattern.test(text)) hits.push({ file, line: index + 1, text });
    }
  }
  return hits;
}

/** @param {string} root @returns {string[]} */
export function scanPaths(root) {
  return trackedFiles(root).filter((file) => PATH_PATTERNS.some((pattern) => pattern.test(file)));
}

/** @param {string} [root] @returns {{ content: AllowlistEntry[] }} */
export function loadAllowlist(root = REPO_ROOT) {
  const raw = JSON.parse(readFileSync(path.join(root, ALLOWLIST_FILE), "utf8"));
  const content = raw.content ?? [];
  for (const [index, entry] of content.entries()) {
    if (!entry.file || !entry.reason || !String(entry.reason).trim()) {
      throw new Error(`${ALLOWLIST_FILE}: content[${index}] needs a file and a reason`);
    }
  }
  return { content };
}

/**
 * Split hits into those an entry tolerates (with the entry) and the rest.
 * An entry matches one file; its `pattern` (a regular expression, matched
 * against the line) narrows it to the lines that are old on purpose. No
 * pattern tolerates every line in that file.
 * @param {Hit[]} hits
 * @param {AllowlistEntry[]} entries
 * @returns {{ skipped: { entry: AllowlistEntry, hits: Hit[] }[], left: Hit[] }}
 */
export function applyAllowlist(hits, entries) {
  /** @type {Map<AllowlistEntry, Hit[]>} */
  const byEntry = new Map(entries.map((entry) => [entry, []]));
  /** @type {Hit[]} */
  const left = [];
  for (const hit of hits) {
    const entry = entries.find(
      (candidate) =>
        candidate.file === hit.file &&
        (candidate.pattern ? new RegExp(candidate.pattern).test(hit.text) : true),
    );
    if (entry) byEntry.get(entry)?.push(hit);
    else left.push(hit);
  }
  const skipped = [...byEntry].map(([entry, matched]) => ({ entry, hits: matched }));
  return { skipped, left };
}

/**
 * @param {string} [root]
 * @returns {{ ok: boolean, text: string }}
 */
export function checkLeftoverNames(root = REPO_ROOT) {
  const { content: entries } = loadAllowlist(root);
  const content = scanContent(root);
  const paths = scanPaths(root);
  const { skipped, left } = applyAllowlist(content, entries);

  const lines = [];
  for (const { entry, hits } of skipped) {
    if (!hits.length) {
      lines.push(
        `stale allowlist entry (matches nothing now, remove it): ${entry.file} — ${entry.reason}`,
      );
      continue;
    }
    lines.push(`skipped ${hits.length} in ${entry.file} — ${entry.reason}`);
    for (const hit of hits) lines.push(`  ${hit.file}:${hit.line}: ${hit.text.trim()}`);
  }
  for (const hit of left) lines.push(`content: ${hit.file}:${hit.line}: ${hit.text.trim()}`);
  for (const file of paths) lines.push(`path: ${file}`);

  const stale = skipped.some(({ hits }) => !hits.length);
  const files = new Set(content.map((hit) => hit.file)).size;
  const summary =
    `leftover-names:check: content ${content.length} hits in ${files} files ` +
    `(${content.length - left.length} allowed), paths ${paths.length}`;
  lines.push(summary);
  if (left.length || paths.length || stale) {
    lines.push("The old product name is gone: rename it, or add a reasoned allowlist entry.");
    return { ok: false, text: lines.join("\n") };
  }
  return { ok: true, text: lines.join("\n") };
}

/** @param {string} bin @param {string[]} args @param {string} cwd */
function run(bin, args, cwd) {
  try {
    return execFileSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    if (error?.status === 1) return String(error.stdout ?? "");
    throw error;
  }
}

/** @param {string[]} argv */
function parseArgs(argv) {
  const options = { root: REPO_ROOT };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") options.root = path.resolve(argv[++i] ?? "");
  }
  return options;
}

const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const { root } = parseArgs(process.argv.slice(2));
  try {
    const { ok, text } = checkLeftoverNames(root);
    (ok ? process.stdout : process.stderr).write(`${text}\n`);
    if (!ok) process.exit(1);
  } catch (error) {
    process.stderr.write(`leftover-names:check: ${error?.message ?? error}\n`);
    process.exit(2);
  }
}
