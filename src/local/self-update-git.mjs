// Updating an ADE that runs from a git checkout (`node scripts/start-local.mjs`, `npm run dev`).
// The repository may be connected to Lovable, so history is never rewritten: no stash, rebase,
// merge, force or checkout happens here. A checkout is only ever fast-forwarded, and only when
// it is clean, on a branch with an upstream, and has no commits of its own.
import { existsSync } from "node:fs";
import path from "node:path";

const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo", GIT_OPTIONAL_LOCKS: "0" };
const LOG_CAP = 2000;

/** Last part of a command's output, capped, so an error stays readable and bounded. */
export const capLog = (text, max = LOG_CAP) => {
  const t = String(text ?? "").trim();
  return t.length > max ? `…${t.slice(-max)}` : t;
};

const short = (sha) => String(sha ?? "").slice(0, 7);

/**
 * What the checkout looks like right now, from local refs (the last fetch decides "behind").
 * `refusal` is why it must not be updated (null when it may be); `hard` refusals mean the
 * state cannot be judged at all, so they show even when nothing is behind.
 */
export async function gitStatus({ run, root, env = process.env }) {
  const git = (args, timeout = 15_000) =>
    run("git", args, { cwd: root, timeout, env: { ...env, ...GIT_ENV } });
  const out = async (args) => {
    const r = await git(args);
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const head = await out(["rev-parse", "HEAD"]);
  if (!head)
    return {
      ok: false,
      refusal: "Couldn't read this ADE's git checkout. Update it there with `git pull`.",
      hard: true,
    };
  let operation = null;
  for (const [name, label] of [
    ["MERGE_HEAD", "merge"],
    ["rebase-merge", "rebase"],
    ["rebase-apply", "rebase"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
  ]) {
    const p = await out(["rev-parse", "--git-path", name]);
    if (p && existsSync(path.resolve(root, p))) {
      operation = label;
      break;
    }
  }
  const branchName = await out(["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchName && branchName !== "HEAD" ? branchName : null;
  const upstream = branch
    ? await out(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])
    : null;
  const upstreamHead = upstream ? await out(["rev-parse", "@{u}"]) : null;
  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const counts = (await out(["rev-list", "--left-right", "--count", "HEAD...@{u}"]))
      ?.split(/\s+/)
      .map(Number);
    if (counts?.length === 2 && counts.every(Number.isInteger)) [ahead, behind] = counts;
  }
  // Untracked files count unless git ignores them; gitignored paths never show here.
  const porcelain = (await git(["status", "--porcelain"])).stdout.split(/\r?\n/).filter(Boolean);
  const dirty = porcelain.map((line) => line.slice(3).replace(/^"|"$/g, ""));
  let refusal = null;
  let hard = false;
  if (operation) {
    refusal = `This ADE's checkout is in the middle of a ${operation}. Finish or abort it there, then update.`;
    hard = true;
  } else if (!branch) {
    refusal = "This ADE's checkout isn't on a branch. Check one out there, then update.";
    hard = true;
  } else if (!upstream) {
    refusal = `This ADE's branch (${branch}) has no upstream. Set one there with \`git branch --set-upstream-to\`, then update.`;
    hard = true;
  } else if (dirty.length) {
    refusal = `This ADE has uncommitted changes in ${dirty[0]}${dirty.length > 1 ? ` and ${dirty.length - 1} more` : ""}. Commit or stash them there, then update.`;
  } else if (ahead > 0) {
    refusal = `Local commits not on ${upstream}; update it there.`;
  }
  return {
    ok: true,
    head,
    branch,
    upstream,
    upstreamHead,
    ahead,
    behind,
    dirty,
    operation,
    refusal,
    hard,
  };
}

/** `git fetch` with a timeout; never prompts for credentials. */
export async function gitFetch({ run, root, env = process.env, timeout = 45_000 }) {
  const r = await run("git", ["fetch"], { cwd: root, timeout, env: { ...env, ...GIT_ENV } });
  return r.code === 0
    ? { ok: true }
    : { ok: false, error: `git fetch failed: ${capLog(r.stderr || r.stdout, 400)}` };
}

export const shortSha = short;

/**
 * Fast-forward, install dependencies if the lockfile changed, build. On failure the checkout goes
 * back to where it was: `git reset --hard <old HEAD>` runs only when THIS update moved HEAD and the
 * tree was verified clean just before, so it discards nothing but our own fast-forward (it is the
 * only reset in ADE, and it never runs on a checkout we didn't move). Dependencies are reinstalled
 * for the old lockfile if we had changed them, and the old build is made again.
 * @returns {Promise<{ ok: true, from: string, to: string } | { ok: false, error: string }>}
 */
export async function gitUpdate({
  run,
  root,
  npm,
  env = process.env,
  timeout = 600_000,
  step = () => {},
}) {
  const git = (args, t = 120_000) =>
    run("git", args, { cwd: root, timeout: t, env: { ...env, ...GIT_ENV } });
  const npmRun = (args) => run(npm, args, { cwd: root, timeout, env });
  const before = await gitStatus({ run, root, env });
  if (!before.ok || before.refusal)
    return { ok: false, error: before.refusal ?? "Couldn't read this ADE's git checkout." };
  if (before.behind === 0) return { ok: false, error: "ADE is already up to date." };
  const from = before.head;
  step("pulling");
  const pulled = await git(["pull", "--ff-only"]);
  if (pulled.code !== 0)
    // A refused fast-forward moves nothing, so there is nothing to put back.
    return {
      ok: false,
      error: `git pull --ff-only failed: ${capLog(pulled.stderr || pulled.stdout)}`,
    };
  const to = (await git(["rev-parse", "HEAD"])).stdout.trim();
  const moved = to !== from;
  let installed = false;
  const fail = async (what, result) => {
    const reason = `${what} failed: ${capLog(result.stderr || result.stdout)}`;
    if (!moved) return { ok: false, error: reason };
    // Re-check just before the only reset: it may discard nothing but our own fast-forward.
    const head = await git(["rev-parse", "HEAD"]);
    const tree = await git(["status", "--porcelain"]);
    if (head.code !== 0 || head.stdout.trim() !== to || tree.code !== 0 || tree.stdout.trim())
      return {
        ok: false,
        error: `${reason}\nThe checkout changed during the update, so it was left as is (now at ${short(head.stdout.trim())}${tree.stdout.trim() ? ", with uncommitted changes" : ""}; ADE was at ${short(from)} before).`,
      };
    const back = await git(["reset", "--hard", from]);
    const notes = [];
    if (back.code !== 0)
      notes.push(`Putting ${short(from)} back failed: ${capLog(back.stderr || back.stdout, 300)}`);
    else {
      notes.push(`ADE was put back on ${short(from)}.`);
      if (installed) {
        const deps = await npmRun(["ci"]);
        if (deps.code !== 0)
          notes.push(
            `Reinstalling its dependencies failed: ${capLog(deps.stderr || deps.stdout, 300)}`,
          );
      }
      const rebuilt = await npmRun(["run", "build"]);
      if (rebuilt.code !== 0)
        notes.push(`Rebuilding it failed: ${capLog(rebuilt.stderr || rebuilt.stdout, 300)}`);
    }
    return { ok: false, error: `${reason}\n${notes.join(" ")}` };
  };
  const changed = (
    await git(["diff", "--name-only", from, to, "--", "package-lock.json"])
  ).stdout.trim();
  if (changed) {
    step("installing");
    installed = true;
    const deps = await npmRun(["ci"]);
    if (deps.code !== 0) return fail("npm ci", deps);
  }
  step("building");
  const built = await npmRun(["run", "build"]);
  if (built.code !== 0) return fail("npm run build", built);
  return { ok: true, from, to };
}
