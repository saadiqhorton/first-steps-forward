// ADE updating itself from npm, with no network: a local registry, a fake `npm` and a fake
// install folder. HOME is remapped before anything could resolve ADE's data dir.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-selfupdate-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.env.USERPROFILE = home;
const { createSelfUpdate, detectInstall } = await import("./self-update.mjs");

/** A registry answering `latest`, and a global npm folder with ADE 0.1.17 installed. */
async function fixture({ latest = "0.1.18", failInstall = false, brokenStart = false } = {}) {
  const dir = mkdtempSync(path.join(home, "f-"));
  const globalRoot = path.join(dir, "lib", "node_modules");
  const root = path.join(globalRoot, "@dezignerdrugz", "ade");
  const writeVersion = (v, broken = false) => {
    mkdirSync(path.join(root, "bin"), { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: v }));
    writeFileSync(
      path.join(root, "bin", "ade.mjs"),
      broken ? "process.exit(3)\n" : "process.exit(0)\n",
    );
  };
  writeVersion("0.1.17");
  const log = path.join(dir, "npm.log");
  const npm = path.join(dir, "npm.mjs");
  writeFileSync(
    npm,
    `#!${process.execPath}
import fs from "node:fs";
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
if (a[0] === "root") { console.log(${JSON.stringify(globalRoot)}); process.exit(0); }
if (a[0] === "install") {
  if (${failInstall}) { console.error("npm ERR! EACCES: permission denied"); process.exit(243); }
  const v = a[2].split("@").pop();
  const broken = ${brokenStart} && v === ${JSON.stringify(latest)};
  fs.mkdirSync(${JSON.stringify(path.join(root, "bin"))}, { recursive: true });
  fs.writeFileSync(${JSON.stringify(path.join(root, "package.json"))}, JSON.stringify({ version: v }));
  fs.writeFileSync(${JSON.stringify(path.join(root, "bin", "ade.mjs"))}, broken ? "process.exit(3)" : "process.exit(0)");
}
`,
  );
  chmodSync(npm, 0o755);
  const hits = [];
  const registry = http.createServer((req, res) => {
    hits.push(req.url);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ name: "@dezignerdrugz/ade", version: latest }));
  });
  await new Promise((r) => registry.listen(0, "127.0.0.1", r));
  const env = {
    ...process.env,
    ADE_UPDATE_NPM: npm,
    ADE_UPDATE_REGISTRY: `http://127.0.0.1:${registry.address().port}`,
  };
  test.after(() => registry.close());
  return {
    dir,
    root,
    env,
    hits,
    installs: () =>
      (existsSync(log) ? readFileSync(log, "utf8") : "")
        .split("\n")
        .filter((l) => l.startsWith("install")),
  };
}

const make = (f, extra = {}) =>
  createSelfUpdate({
    dataDir: path.join(f.dir, ".ade"),
    sessions: () => [],
    root: f.root,
    version: "0.1.17",
    env: f.env,
    poll: 10,
    ...extra,
  });

test("a global npm install sees the newer version and caches the registry answer", async () => {
  const f = await fixture();
  const u = make(f);
  const s = await u.refresh();
  assert.equal(s.kind, "npm");
  assert.equal(s.canUpdate, true);
  assert.equal(s.latest, "0.1.18");
  assert.equal(s.updateAvailable, true);
  assert.deepEqual(f.hits, ["/@dezignerdrugz%2fade/latest"]);
  await u.refresh();
  assert.equal(f.hits.length, 1, "within 6 hours the last answer is reused");
  await u.refresh({ force: true });
  assert.equal(f.hits.length, 2);
});

test("up to date: no update offered, and starting says so", async () => {
  const f = await fixture({ latest: "0.1.17" });
  const u = make(f);
  assert.equal((await u.refresh()).updateAvailable, false);
  const r = await u.start();
  assert.equal(r.ok, false);
  assert.match(r.error, /up to date/);
  assert.deepEqual(f.installs(), []);
});

test("registry failure is reported, not hidden", async () => {
  const f = await fixture();
  f.env.ADE_UPDATE_REGISTRY = "http://127.0.0.1:1";
  const s = await make(f).refresh();
  assert.match(s.checkError, /Couldn't check for a newer ADE/);
  assert.equal(s.updateAvailable, false);
});

test("npx is not updated in place; the next launch fetches the latest", async () => {
  const f = await fixture();
  const run = async () => ({ code: 0, stdout: path.join(f.dir, "elsewhere") + "\n", stderr: "" });
  const npx = await detectInstall({
    root: path.join(f.dir, "_npx", "abc", "node_modules", "@dezignerdrugz", "ade"),
    npm: "npm",
    run,
    env: {},
  });
  assert.equal(npx.kind, "npx");
  assert.equal(npx.canUpdate, false);
  assert.match(npx.message, /next launch fetches the latest.*npx @dezignerdrugz\/ade@latest/);
});

test("a project-local install is updated inside its project, without -g", async () => {
  const f = await fixture();
  const project = path.join(f.dir, "project");
  const root = path.join(project, "node_modules", "@dezignerdrugz", "ade");
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(project, "package.json"), "{}");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.17" }));
  const u = make({ ...f, root });
  const s = await u.refresh();
  assert.equal(s.kind, "project");
  assert.equal(s.canUpdate, true);
  assert.equal(s.updateAvailable, true);
  assert.equal(
    (
      await detectInstall({
        root: f.dir,
        npm: "npm",
        run: async () => ({ code: 1, stdout: "", stderr: "" }),
        env: {},
      })
    ).kind,
    "unknown",
  );
});

test("update: installs the exact version, then restarts only once no agent is working", async () => {
  const f = await fixture();
  let busy = 1;
  const restarts = [];
  const u = make(f, {
    sessions: () => (busy ? [{ status: "working" }] : [{ status: "ready" }]),
    launcher: () => ({ restart: () => void restarts.push("restart") }),
  });
  assert.equal((await u.refresh()).updateAvailable, true);
  const started = await u.start();
  assert.equal(started.ok, true);
  for (let i = 0; i < 200 && (await u.status()).state !== "waiting"; i++)
    await new Promise((r) => setTimeout(r, 20));
  const waiting = await u.status();
  assert.equal(waiting.state, "waiting");
  assert.equal(waiting.waitingFor, 1);
  assert.equal(waiting.target, "0.1.18");
  assert.equal(waiting.installedVersion, "0.1.18");
  assert.equal(waiting.version, "0.1.17", "the running version only changes after the restart");
  assert.deepEqual(restarts, []);
  assert.equal(f.installs().length, 1);
  assert.match(
    f.installs()[0],
    /^install -g @dezignerdrugz\/ade@0\.1\.18 --registry http:\/\/127\.0\.0\.1:\d+$/,
  );
  busy = 0;
  await u.settled();
  assert.deepEqual(restarts, ["restart"]);
  assert.equal((await u.status()).state, "restarting");
});

test("nothing can restart ADE: installed, and it says to restart it yourself", async () => {
  const f = await fixture();
  const u = make(f);
  await u.refresh();
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "installed");
  assert.equal(s.canRestart, false);
});

test("npm failing is shown with npm's own words", async () => {
  const f = await fixture({ failInstall: true });
  const u = make(f);
  await u.refresh();
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed");
  assert.match(s.error, /could not install ADE 0\.1\.18/);
  assert.match(s.error, /EACCES/);
});

test("a new version that does not start is rolled back to the old one", async () => {
  const f = await fixture({ brokenStart: true });
  const restarts = [];
  const u = make(f, { launcher: () => ({ restart: () => void restarts.push(1) }) });
  await u.refresh();
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed");
  assert.match(s.error, /did not start.*ADE 0\.1\.17 was put back/s);
  assert.equal(s.installedVersion, "0.1.17");
  assert.deepEqual(restarts, []);
  assert.equal(f.installs().length, 2);
});
