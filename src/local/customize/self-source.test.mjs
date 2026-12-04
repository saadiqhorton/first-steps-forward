// What the npm package ships as `self-source/` for Customize ADE: tracked source only,
// never secrets or private machine state.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir, git } from "./fixture.test-helper.mjs";

const { assertNoSecrets, isSecretLike, selfSourceFiles, stageSelfSource } =
  await import("../../../scripts/self-source.mjs");
const root = fileURLToPath(new URL("../../../", import.meta.url));

function repoWith(files) {
  const dir = tempDir("ade-selfsrc-");
  git(dir, "init", "-q");
  for (const file of files) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), file);
  }
  git(dir, "add", "-f", "-A");
  git(dir, "commit", "-q", "-m", "x");
  return dir;
}

test("self-source keeps tracked source and drops build output, notes and secret-like files", async () => {
  const keep = [
    "package.json",
    "package-lock.json",
    "src/local/a.mjs",
    "src/local/a.test.mjs",
    "src/x.d.mts",
    "design/a.md",
    "docs/adr/a.md",
    "public/a.png",
    "scripts/a.mjs",
  ];
  const drop = [
    "node_modules/x/index.js",
    ".output/public/a.js",
    "artifacts/a.png",
    "desktop/main/index.ts",
    "cook/BRIEF.md",
    "cook-archive/a",
    "docs/superpowers/plans/a.md",
    "research_notes/a.md",
    "reports/a.md",
    ".untangle/a.md",
    ".lovable/project.json",
    ".cursor/skills/a.md",
    "an-unexpected-folder/a.md",
    "an-unexpected-root-file.md",
    "tmp/a",
    ".pack/a",
    ".env",
    ".env.local",
    "src/.env.production",
    "keys/server.pem",
    "keys/a.key",
    "src/server.pfx",
    "src/.ade/workspace.json",
    ".claude/settings.local.json",
    "remote-token",
  ];
  const repo = repoWith([...keep, ...drop]);
  assert.deepEqual(selfSourceFiles(repo).sort(), [...keep].sort());
  const dest = path.join(tempDir("ade-selfsrc-out-"), "self-source");
  await stageSelfSource(repo, dest);
  for (const file of keep) assert.ok(existsSync(path.join(dest, file)), file);
  for (const file of drop) assert.ok(!existsSync(path.join(dest, file)), file);
});

test("self-source refuses a source directory replaced with a symbolic link", async () => {
  const repo = repoWith(["src/file.mjs", "notes/file.mjs"]);
  renameSync(path.join(repo, "src"), path.join(repo, "src-original"));
  symlinkSync(path.join(repo, "notes"), path.join(repo, "src"), "junction");
  const dest = path.join(tempDir("ade-selfsrc-out-"), "self-source");
  await assert.rejects(stageSelfSource(repo, dest), /cannot copy a symbolic link/);
});

test("packaging fails when a secret-like file is in self-source", async () => {
  for (const name of [
    ".env",
    ".env.local",
    "a.pem",
    "deep/a.key",
    ".output/public/server.p12",
    "src/local/.ade/workspace.json",
    ".claude/settings.local.json",
    "remote-token",
  ]) {
    const dir = tempDir("ade-selfsrc-bad-");
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), "secret");
    await assert.rejects(assertNoSecrets(dir), /secret-like files/, name);
  }
  await assertNoSecrets(tempDir("ade-selfsrc-good-"));
  assert.equal(isSecretLike("src/environment.ts"), false);
  assert.equal(isSecretLike("src/monkey.mjs"), false);
});

test("this repository's own source is staged complete", () => {
  const files = new Set(selfSourceFiles(root));
  for (const file of [
    "package.json",
    "package-lock.json",
    "src/local/ade-local.mjs",
    "bin/ade.mjs",
    "src/tokens.css",
    "vite.config.ts",
  ])
    assert.ok(files.has(file), file);
  assert.ok(
    [...files].every((file) => !file.startsWith("node_modules/") && !file.startsWith("cook/")),
  );
});

test("private working directories stay out of the public Git tree", () => {
  const privateDirs = [
    ".untangle",
    "artifacts",
    "cook",
    "cook-archive",
    "docs/superpowers",
    "reports",
    "research_notes",
  ];
  assert.equal(git(root, "ls-files", "--", ...privateDirs), "");
  for (const dir of privateDirs) {
    assert.equal(git(root, "check-ignore", "--", `${dir}/example.md`), `${dir}/example.md`);
  }
});
