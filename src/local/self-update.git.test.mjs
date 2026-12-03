// Updating an ADE that runs from a git checkout: only ever a fast-forward of a clean checkout, and
// nothing is ever stashed, merged, rebased or reset except our own failed fast-forward. Real git
// against temp repos with a bare temp "remote"; npm is a script that logs and can fail the build.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runCommand } from "./spawn.mjs";
import { tempDir, git } from "./customize/fixture.test-helper.mjs";

const home = tempDir("ade-selfgit-home-");
process.env.HOME = home;
process.env.USERPROFILE = home;
const { createSelfUpdate } = await import("./self-update.mjs");

const write = (dir, rel, text) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};

/** A bare remote, the ADE checkout (a clone), and a second clone to push new commits from. */
function repos() {
  const base = tempDir("ade-selfgit-");
  const remote = path.join(base, "remote.git");
  git(base, "init", "-q", "--bare", "-b", "main", remote);
  const clone = (name) => {
    const dir = path.join(base, name);
    git(base, "clone", "-q", remote, dir);
    git(dir, "checkout", "-q", "-B", "main");
    return dir;
  };
  const seed = clone("seed");
  write(seed, "package.json", JSON.stringify({ name: "ade", version: "1.0.0" }));
  write(seed, "package-lock.json", '{"v":1}');
  write(seed, ".gitignore", "node_modules\n.output\n");
  write(seed, "src/a.txt", "one\n");
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "first");
  git(seed, "push", "-q", "-u", "origin", "main");
  const ade = clone("ade");
  git(ade, "branch", "-q", "--set-upstream-to=origin/main", "main");
  const other = clone("other");
  const push = (edit, message = "more") => {
    edit(other);
    git(other, "add", "-A");
    git(other, "commit", "-q", "-m", message);
    git(other, "push", "-q", "origin", "main");
    return git(other, "rev-parse", "HEAD");
  };
  // A fake npm: logs its arguments; `run build` fails when the working folder holds FAIL_BUILD.
  const log = path.join(base, "npm.log");
  const npm = path.join(base, "npm.mjs");
  writeFileSync(
    npm,
    `#!${process.execPath}
import fs from "node:fs";
const a = process.argv.slice(2);
const bad = a[0] === "run" && fs.existsSync("FAIL_BUILD");
fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + (bad ? " (fails)" : "") + "\\n");
if (bad) { console.error("x".repeat(5000) + " build exploded"); process.exit(1); }
`,
  );
  chmodSync(npm, 0o755);
  const calls = () =>
    existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  const make = (extra = {}) =>
    createSelfUpdate({
      dataDir: path.join(base, ".ade"),
      sessions: () => [],
      root: ade,
      version: "1.0.0",
      env: { ...process.env, ADE_UPDATE_NPM: npm },
      poll: 10,
      ...extra,
    });
  return {
    base,
    ade,
    other,
    push,
    calls,
    make,
    head: (dir = ade) => git(dir, "rev-parse", "HEAD"),
  };
}

test("a clean checkout behind its upstream shows the commits and fast-forwards, builds, then says to restart", async () => {
  const r = repos();
  const old = r.head();
  const newHead = r.push((d) => write(d, "src/a.txt", "one\ntwo\n"));
  const u = r.make();
  const before = await u.refresh({ force: true });
  assert.equal(before.kind, "checkout");
  assert.equal(before.updateAvailable, true);
  assert.equal(before.latestLabel, "1 new commit");
  assert.deepEqual(before.git, { branch: "main", upstream: "origin/main", ahead: 0, behind: 1 });
  assert.equal(before.installedVersion, old.slice(0, 7));
  assert.equal(before.latest, newHead.slice(0, 7));
  const started = await u.start();
  assert.equal(started.ok, true);
  await u.settled();
  const after = await u.status();
  assert.equal(after.state, "installed", "nothing can restart this ADE, so it says so");
  assert.equal(after.canRestart, false);
  assert.match(after.restartHint, /node scripts\/start-local\.mjs/);
  assert.equal(r.head(), newHead);
  assert.equal(readFileSync(path.join(r.ade, "src/a.txt"), "utf8"), "one\ntwo\n");
  assert.deepEqual(r.calls(), ["run build"], "the lockfile did not change, so no npm ci");
  assert.equal(after.installedVersion, newHead.slice(0, 7));
  assert.equal(after.updateAvailable, false);
});

test("npm ci runs, before the build, only when package-lock.json changed", async () => {
  const r = repos();
  r.push((d) => write(d, "package-lock.json", '{"v":2}'));
  const u = r.make();
  await u.refresh({ force: true });
  await u.start();
  await u.settled();
  assert.deepEqual(r.calls(), ["ci", "run build"]);
  assert.equal((await u.status()).state, "installed");
});

test("with a launcher, it waits for agents to be idle and then restarts", async () => {
  const r = repos();
  r.push((d) => write(d, "src/a.txt", "two\n"));
  let busy = 1;
  const restarts = [];
  const u = r.make({
    sessions: () => (busy ? [{ status: "working" }] : []),
    launcher: () => ({ restart: () => void restarts.push(1) }),
  });
  await u.refresh({ force: true });
  await u.start();
  for (let i = 0; i < 300 && (await u.status()).state !== "waiting"; i++)
    await new Promise((x) => setTimeout(x, 20));
  assert.equal((await u.status()).state, "waiting");
  assert.deepEqual(restarts, []);
  busy = 0;
  await u.settled();
  assert.deepEqual(restarts, [1]);
});

test("a dirty tree is refused, and nothing in it is touched", async () => {
  const r = repos();
  r.push((d) => write(d, "src/a.txt", "one\nremote\n"));
  write(r.ade, "src/a.txt", "one\nmy edit\n");
  write(r.ade, "notes.txt", "untracked and not ignored\n");
  write(r.ade, "node_modules/x.js", "ignored files do not count\n");
  const head = r.head();
  const porcelain = git(r.ade, "status", "--porcelain");
  const u = r.make();
  const s = await u.refresh({ force: true });
  assert.equal(s.canUpdate, false);
  assert.equal(s.updateAvailable, false);
  assert.match(
    s.message,
    /^This ADE has uncommitted changes in src\/a\.txt and 1 more\. Commit or stash them there, then update\.$/,
  );
  const res = await u.start();
  assert.equal(res.ok, false);
  assert.equal(res.code, 409);
  assert.match(res.error, /uncommitted changes in/);
  assert.equal(r.head(), head);
  assert.equal(git(r.ade, "status", "--porcelain"), porcelain);
  assert.equal(readFileSync(path.join(r.ade, "src/a.txt"), "utf8"), "one\nmy edit\n");
  assert.equal(readFileSync(path.join(r.ade, "notes.txt"), "utf8"), "untracked and not ignored\n");
  assert.equal(git(r.ade, "stash", "list"), "");
  assert.deepEqual(r.calls(), []);
});

test("ignored files alone leave the checkout clean", async () => {
  const r = repos();
  r.push((d) => write(d, "src/a.txt", "two\n"));
  write(r.ade, ".output/public/index.html", "built\n");
  const s = await r.make().refresh({ force: true });
  assert.equal(s.canUpdate, true);
  assert.equal(s.updateAvailable, true);
});

test("local commits (ahead, or diverged) are refused: update it there", async () => {
  const r = repos();
  write(r.ade, "mine.txt", "mine\n");
  git(r.ade, "add", "-A");
  git(r.ade, "commit", "-q", "-m", "local work");
  const mine = r.head();
  const u = r.make();
  // Ahead only: nothing to update, but asking says why it would not be done.
  assert.match((await u.start()).error, /^Local commits not on origin\/main; update it there\.$/);
  // Diverged: something to pull too.
  r.push((d) => write(d, "src/a.txt", "remote\n"));
  const s = await u.refresh({ force: true });
  assert.equal(s.canUpdate, false);
  assert.equal(s.message, "Local commits not on origin/main; update it there.");
  assert.equal((await u.start()).ok, false);
  assert.equal(r.head(), mine, "no merge, no rebase");
  assert.equal(git(r.ade, "log", "--merges", "--format=%H"), "");
  assert.deepEqual(r.calls(), []);
});

test("a branch with no upstream is refused", async () => {
  const r = repos();
  git(r.ade, "checkout", "-q", "-b", "feature");
  const u = r.make();
  const s = await u.refresh({ force: true });
  assert.equal(s.canUpdate, false);
  assert.match(s.message, /branch \(feature\) has no upstream/);
  assert.equal((await u.start()).code, 409);
});

test("a checkout in the middle of a merge is refused", async () => {
  const r = repos();
  r.push((d) => write(d, "src/a.txt", "two\n"));
  writeFileSync(path.join(r.ade, ".git", "MERGE_HEAD"), r.head() + "\n");
  const s = await r.make().refresh({ force: true });
  assert.equal(s.canUpdate, false);
  assert.match(s.message, /in the middle of a merge\. Finish or abort it there/);
});

test("a build failure puts the checkout back on its old commit, reinstalls and rebuilds it", async () => {
  const r = repos();
  const old = r.head();
  r.push((d) => {
    write(d, "package-lock.json", '{"v":3}');
    write(d, "FAIL_BUILD", "yes\n");
  });
  const u = r.make();
  await u.refresh({ force: true });
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed");
  assert.match(s.error, /npm run build failed: .*build exploded/s);
  assert.match(s.error, new RegExp(`put back on ${old.slice(0, 7)}`));
  assert.ok(s.error.length < 4000, "the log is capped");
  assert.equal(r.head(), old);
  assert.equal(existsSync(path.join(r.ade, "FAIL_BUILD")), false);
  // ci for the new lockfile, the failed build, then ci and a build for the old version.
  assert.deepEqual(r.calls(), ["ci", "run build (fails)", "ci", "run build"]);
  assert.equal(git(r.ade, "status", "--porcelain"), "");
});

test("a failed pull moves nothing and resets nothing", async () => {
  const r = repos();
  const old = r.head();
  r.push((d) => write(d, "src/a.txt", "two\n"));
  const u = r.make();
  await u.refresh({ force: true });
  // The remote disappears between the check and the pull.
  git(r.ade, "remote", "set-url", "origin", path.join(r.base, "gone.git"));
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed");
  assert.match(s.error, /git (pull|fetch) .*failed/);
  assert.equal(r.head(), old);
});

/** A failing build during which the person touches the checkout (injected through `run`). */
async function failedBuildWith(during) {
  const r = repos();
  const old = r.head();
  const pushed = r.push((d) => write(d, "FAIL_BUILD", "yes\n"));
  const run = async (bin, args, opts = {}) => {
    if (args[0] === "run" && args[1] === "build") during(r);
    return runCommand(bin, args, { killGroup: true, ...opts });
  };
  const u = r.make({ run });
  await u.refresh({ force: true });
  await u.start();
  await u.settled();
  return { r, old, pushed, s: await u.status() };
}

test("a commit made during the build is never reset away", async () => {
  const { r, pushed, s } = await failedBuildWith((r) => {
    write(r.ade, "mine.txt", "mine\n");
    git(r.ade, "add", "-A");
    git(r.ade, "commit", "-q", "-m", "mine");
  });
  assert.equal(s.state, "failed");
  assert.match(s.error, /The checkout changed during the update, so it was left as is/);
  assert.notEqual(r.head(), pushed);
  assert.equal(readFileSync(path.join(r.ade, "mine.txt"), "utf8"), "mine\n");
  assert.equal(git(r.ade, "log", "-1", "--format=%s"), "mine");
});

test("an edit made during the build is never reset away", async () => {
  const { r, pushed, s } = await failedBuildWith((r) => write(r.ade, "src/a.txt", "my edit\n"));
  assert.equal(s.state, "failed");
  assert.match(s.error, /The checkout changed during the update, so it was left as is/);
  assert.equal(r.head(), pushed);
  assert.equal(readFileSync(path.join(r.ade, "src/a.txt"), "utf8"), "my edit\n");
});
