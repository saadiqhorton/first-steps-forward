// FSF updating itself from npm, with no network: a local registry, a fake `npm` and a fake
// install folder. HOME is remapped before anything could resolve FSF's data dir.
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

const home = mkdtempSync(path.join(os.tmpdir(), "fsf-selfupdate-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.env.USERPROFILE = home;
const { createSelfUpdate, detectInstall, REGISTRY_CHECK_EVERY_MS } =
  await import("./self-update.mjs");

/** A fake `bin/fsf.mjs`: serves /api/hello on --port with its package's version; or throws, or never listens. `legacy` answers the pre-rename `ade` field instead of `fsf`. */
const fakeBin = (mode = "ok") => {
  const helloKey = mode === "legacy" ? "ade" : "fsf";
  return `import http from "node:http";
import fs from "node:fs";
${mode === "throw" ? 'throw new Error("cannot load the server");' : ""}
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const version = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
fs.appendFileSync(new URL("../smoke.log", import.meta.url), JSON.stringify({ port, home: process.env.HOME }) + "\\n");
${mode === "hang" ? "setInterval(() => {}, 1000);" : `http.createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ${helloKey}: true, version })); }).listen(port, "127.0.0.1");`}
`;
};

/** A registry answering `latest`, and a global npm folder with FSF 0.1.17 installed. */
async function fixture({
  latest = "0.1.18",
  failInstall = false,
  brokenStart = false,
  hangStart = false,
  legacyStart = false,
  hangInstall = false,
} = {}) {
  const dir = mkdtempSync(path.join(home, "f-"));
  const globalRoot = path.join(dir, "lib", "node_modules");
  const root = path.join(globalRoot, "@dezignerdrugz", "first-steps-forward");
  const writeVersion = (v) => {
    mkdirSync(path.join(root, "bin"), { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: v }));
    writeFileSync(path.join(root, "bin", "fsf.mjs"), fakeBin());
  };
  writeVersion("0.1.17");
  const log = path.join(dir, "npm.log");
  const npm = path.join(dir, "npm.mjs");
  writeFileSync(
    npm,
    `#!${process.execPath}
import fs from "node:fs";
const FAKE = ${JSON.stringify({ ok: fakeBin("ok"), throw: fakeBin("throw"), hang: fakeBin("hang"), legacy: fakeBin("legacy") })};
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
if (a[0] === "root") { console.log(${JSON.stringify(globalRoot)}); process.exit(0); }
if (a[0] === "install") {
  if (${hangInstall} && a[2].endsWith(${JSON.stringify(latest)})) { setInterval(() => {}, 1000); await new Promise(() => {}); }
  if (${failInstall} && a[2].endsWith(${JSON.stringify(latest)})) { console.error("npm ERR! EACCES: permission denied"); process.exit(243); }
  const v = a[2].split("@").pop();
  const mode = v !== ${JSON.stringify(latest)} ? "ok" : ${brokenStart} ? "throw" : ${hangStart} ? "hang" : ${legacyStart} ? "legacy" : "ok";
  fs.mkdirSync(${JSON.stringify(path.join(root, "bin"))}, { recursive: true });
  fs.writeFileSync(${JSON.stringify(path.join(root, "package.json"))}, JSON.stringify({ version: v }));
  fs.writeFileSync(${JSON.stringify(path.join(root, "bin", "fsf.mjs"))}, FAKE[mode]);
}
`,
  );
  chmodSync(npm, 0o755);
  const hits = [];
  const registry = http.createServer((req, res) => {
    hits.push(req.url);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ name: "@dezignerdrugz/first-steps-forward", version: latest }));
  });
  await new Promise((r) => registry.listen(0, "127.0.0.1", r));
  const env = {
    ...process.env,
    FSF_UPDATE_NPM: npm,
    FSF_UPDATE_REGISTRY: `http://127.0.0.1:${registry.address().port}`,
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
    dataDir: path.join(f.dir, ".fsf"),
    sessions: () => [],
    root: f.root,
    version: "0.1.17",
    env: f.env,
    poll: 10,
    smokeTimeout: 1500,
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
  assert.deepEqual(f.hits, ["/@dezignerdrugz%2ffirst-steps-forward/latest"]);
  await u.refresh();
  assert.equal(f.hits.length, 1, "a fresh answer is reused");
  await u.refresh({ force: true });
  assert.equal(f.hits.length, 2);
});

test("the registry answer is trusted for at most 30 minutes, so a new release shows up", async () => {
  const f = await fixture();
  let clock = 1_000_000;
  const u = make(f, { now: () => clock });
  assert.equal(REGISTRY_CHECK_EVERY_MS, 30 * 60 * 1000);
  await u.refresh();
  clock += REGISTRY_CHECK_EVERY_MS - 1;
  await u.refresh();
  assert.equal(f.hits.length, 1, "within 30 minutes the last answer is reused");
  clock += 2;
  await u.refresh();
  assert.equal(f.hits.length, 2, "after 30 minutes a plain status asks again");
  // One request in flight, however many ask at once.
  await Promise.all([
    u.refresh({ force: true }),
    u.refresh({ force: true }),
    u.refresh({ force: true }),
  ]);
  assert.equal(f.hits.length, 3);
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
  f.env.FSF_UPDATE_REGISTRY = "http://127.0.0.1:1";
  const s = await make(f).refresh();
  assert.match(s.checkError, /Couldn't check for a newer FSF/);
  assert.equal(s.updateAvailable, false);
});

test("npx is not updated in place; starting it again with @latest is the update", async () => {
  const f = await fixture();
  const run = async () => ({ code: 0, stdout: path.join(f.dir, "elsewhere") + "\n", stderr: "" });
  const npx = await detectInstall({
    root: path.join(f.dir, "_npx", "abc", "node_modules", "@dezignerdrugz", "first-steps-forward"),
    npm: "npm",
    run,
    env: {},
  });
  assert.equal(npx.kind, "npx");
  assert.equal(npx.canUpdate, false);
  assert.match(npx.message, /starts again with `npx @dezignerdrugz\/first-steps-forward@latest`/);
});

test("an npx FSF still asks the registry and reports the newer version, to restart into", async () => {
  const f = await fixture();
  const root = path.join(
    f.dir,
    "_npx",
    "abc",
    "node_modules",
    "@dezignerdrugz",
    "first-steps-forward",
  );
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.17" }));
  const u = make({ ...f, root });
  const s = await u.refresh();
  assert.equal(s.kind, "npx");
  assert.equal(s.canUpdate, false, "nothing is installed in place");
  assert.equal(s.updateBy, "restart-npx");
  assert.equal(s.latest, "0.1.18");
  assert.equal(s.updateAvailable, true);
  assert.deepEqual(f.hits, ["/@dezignerdrugz%2ffirst-steps-forward/latest"]);
  const r = await u.start();
  assert.equal(r.ok, false);
  assert.equal(r.code, 409);
  assert.deepEqual(f.installs(), []);
});

test("a project-local install is updated inside its project, without -g", async () => {
  const f = await fixture();
  const project = path.join(f.dir, "project");
  const root = path.join(project, "node_modules", "@dezignerdrugz", "first-steps-forward");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: { "@dezignerdrugz/first-steps-forward": "^0.1.0" } }),
  );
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
    /^install -g @dezignerdrugz\/first-steps-forward@0\.1\.18 --registry http:\/\/127\.0\.0\.1:\d+$/,
  );
  busy = 0;
  await u.settled();
  assert.deepEqual(restarts, ["restart"]);
  assert.equal((await u.status()).state, "restarting");
});

test("nothing can restart FSF: installed, and it says to restart it yourself", async () => {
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
  assert.match(s.error, /could not install FSF 0\.1\.18/);
  assert.match(s.error, /EACCES/);
  assert.match(s.error, /FSF 0\.1\.17 was put back/);
  assert.equal(f.installs().length, 2, "the previous version is reinstalled");
});

test("an install that times out is stopped, reported, and the previous version reinstalled", async () => {
  const f = await fixture({ hangInstall: true });
  const u = make(f, { installTimeout: 400 });
  await u.refresh();
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed");
  assert.match(s.error, /timed out installing FSF 0\.1\.18/);
  assert.match(s.error, /FSF 0\.1\.17 was put back/);
  assert.equal(f.installs().length, 2);
});

test("two concurrent starts give one job; the second is told it is busy", async () => {
  const f = await fixture();
  const u = make(f);
  await u.refresh();
  const [a, b] = await Promise.all([u.start(), u.start()]);
  await u.settled();
  const results = [a, b];
  assert.equal(results.filter((r) => r.ok).length, 1);
  const busy = results.find((r) => !r.ok);
  assert.equal(busy.code, 409);
  assert.match(busy.error, /already in progress/);
  assert.equal(f.installs().length, 1, "only one npm install ran");
});

test("a yarn-style or unlisted project folder is not an install FSF can update", async () => {
  const f = await fixture();
  const project = path.join(f.dir, "yarnproj");
  const root = path.join(project, "node_modules", "@dezignerdrugz", "first-steps-forward");
  mkdirSync(root, { recursive: true });
  const run = async () => ({ code: 0, stdout: path.join(f.dir, "elsewhere") + "\n", stderr: "" });
  for (const pkg of [{}, { dependencies: { other: "1" } }, null]) {
    if (pkg) writeFileSync(path.join(project, "package.json"), JSON.stringify(pkg));
    const info = await detectInstall({ root, npm: "npm", run, env: {} });
    assert.equal(info.kind, "unknown");
    assert.equal(info.canUpdate, false);
    assert.match(info.message, /the way you installed it/);
  }
  writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ devDependencies: { "@dezignerdrugz/first-steps-forward": "1" } }),
  );
  assert.equal((await detectInstall({ root, npm: "npm", run, env: {} })).kind, "project");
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
  assert.match(s.error, /did not start.*FSF 0\.1\.17 was put back/s);
  assert.match(s.error, /cannot load the server/);
  assert.equal(s.installedVersion, "0.1.17");
  assert.deepEqual(restarts, []);
  assert.equal(f.installs().length, 2);
});

test("a new version whose server never answers times out and is rolled back", async () => {
  const f = await fixture({ hangStart: true });
  const u = make(f, { smokeTimeout: 600 });
  await u.refresh();
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed");
  assert.match(s.error, /did not answer in time.*FSF 0\.1\.17 was put back/s);
  assert.equal(s.installedVersion, "0.1.17");
});

test("a server answering only the pre-rename hello field is not the new version running, so it rolls back", async () => {
  const f = await fixture({ legacyStart: true });
  const u = make(f, { smokeTimeout: 800 });
  await u.refresh();
  await u.start();
  await u.settled();
  const s = await u.status();
  assert.equal(s.state, "failed", "an old-style peer is not this FSF");
  assert.match(s.error, /did not answer in time.*FSF 0\.1\.17 was put back/s);
  assert.equal(s.installedVersion, "0.1.17");
});

test("the smoke test runs the real server on a loopback port other than 3100, with a throwaway HOME", async () => {
  const f = await fixture();
  const u = make(f);
  await u.refresh();
  await u.start();
  await u.settled();
  const seen = JSON.parse(
    readFileSync(path.join(f.root, "smoke.log"), "utf8").trim().split("\n")[0],
  );
  assert.ok(seen.port > 0 && seen.port !== 3100);
  assert.notEqual(seen.home, process.env.HOME);
  assert.equal(existsSync(seen.home), false, "the throwaway HOME is removed");
});
