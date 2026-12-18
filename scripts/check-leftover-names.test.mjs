// The rename's final gate must fail on a planted old name and pass on the real
// tree: the tests and fixtures that prove the removed name is refused stay old
// on purpose, so an allowlist entry that no longer matches anything fails too.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureTestTmp } from "./run-tests.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "check-leftover-names.mjs");

/** @param {string} dir @param {string[]} args */
function runGate(dir, args = ["--root", dir]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dir },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/**
 * A throwaway git repo of tracked files, so both checks see a real tree.
 * @param {string} name
 * @param {Record<string, string>} files
 * @param {object} [allowlist]
 */
function fixture(name, files, allowlist = { about: "test", content: [] }) {
  const dir = mkdtempSync(path.join(ensureTestTmp(root), `leftover-names-${name}-`));
  const all = { ...files, "scripts/leftover-names.allowlist.json": JSON.stringify(allowlist) };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), `${text}\n`);
  }
  for (const argv of [
    ["init", "-q"],
    ["add", "-A"],
  ]) {
    const result = spawnSync("git", argv, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${argv.join(" ")}: ${result.stderr}`);
  }
  return dir;
}

/** @param {string} dir */
function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

test("the real tree has no leftover old name", () => {
  const result = runGate(root);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /content \d+ hits in \d+ files \(\d+ allowed\), paths 0/);
  const allowlist = JSON.parse(
    readFileSync(path.join(root, "scripts", "leftover-names.allowlist.json"), "utf8"),
  );
  for (const entry of allowlist.content) {
    assert.ok(
      result.output.includes(`in ${entry.file} — ${entry.reason}`),
      `${entry.file} should be reported as skipped, with its reason`,
    );
  }
});

test("a planted old name in file contents fails the gate", () => {
  const dir = fixture("content", { "docs/notes.md": "ADE runs the show." });
  try {
    const result = runGate(dir);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /content: docs\/notes\.md:1: ADE runs the show\./);
  } finally {
    cleanup(dir);
  }
});

test("a planted old name in a tracked path fails the gate", () => {
  const dir = fixture("path", {
    "src/local/ade-updater.mjs": "export const start = 1;",
    "src/local/AdeUpdater.mjs": "export const start = 2;",
  });
  try {
    const result = runGate(dir);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /path: src\/local\/ade-updater\.mjs/);
    assert.match(result.output, /path: src\/local\/AdeUpdater\.mjs/);
  } finally {
    cleanup(dir);
  }
});

test("an allowlisted line passes and prints its reason", () => {
  const dir = fixture(
    "allowed",
    { "src/old.test.mjs": 'assert.equal(isOld("ADE"), false);' },
    {
      about: "test",
      content: [
        { file: "src/old.test.mjs", pattern: "isOld", reason: "asserts the old title is refused" },
      ],
    },
  );
  try {
    const result = runGate(dir);
    assert.equal(result.status, 0, result.output);
    assert.match(
      result.output,
      /skipped 1 in src\/old\.test\.mjs — asserts the old title is refused/,
    );
  } finally {
    cleanup(dir);
  }
});

test("an allowlist entry that matches nothing fails the gate", () => {
  const dir = fixture(
    "stale",
    { "src/clean.mjs": "export const start = 1;" },
    {
      about: "test",
      content: [
        { file: "src/clean.mjs", pattern: "ADE", reason: "asserts the old title is refused" },
      ],
    },
  );
  try {
    const result = runGate(dir);
    assert.equal(result.status, 1, result.output);
    assert.match(
      result.output,
      /stale allowlist entry \(matches nothing now, remove it\): src\/clean\.mjs/,
    );
  } finally {
    cleanup(dir);
  }
});
