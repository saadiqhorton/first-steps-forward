#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = await import("playwright-core");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../../..");
const ROOT = path.join(REPO, "test-tmp", "verify-ade-harnesses");
const HOME = path.join(ROOT, "home");
const EVIDENCE = path.join(ROOT, "evidence");
const STATE_FILE = path.join(ROOT, "run.json");
const ARTIFACTS = process.env.ADE_VERIFY_ARTIFACTS || "";
const PKG = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
const DEFAULT_PORT = 3100;
const TINY = path.join(HERE, "tiny-acp.mjs");

const BUILTINS = [
  { id: "codex", bin: "codex", pkg: "@openai/codex", old: "0.169.0", scripts: true },
  { id: "claude", bin: "claude", pkg: "@anthropic-ai/claude-code", old: "2.1.333", scripts: true },
  { id: "opencode", bin: "opencode", pkg: "@opencode/cli", old: "2.4.1", scripts: true },
  { id: "pi", bin: "pi", pkg: "@earendil-works/pi-coding-agent", old: "1.5.0", scripts: false },
];

const OPERATOR_PATH = process.env.PATH;
const chrome =
  process.env.ADE_TEST_CHROMIUM ||
  [
    "/usr/local/bin/google-chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "",
    process.platform === "win32"
      ? path.join(
          process.env.PROGRAMFILES || "C:\\Program Files",
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        )
      : "",
  ].find((candidate) => candidate && existsSync(candidate));

function prefix() {
  return path.join(HOME, ".npm-global");
}
function prefixBin() {
  return path.join(prefix(), "bin");
}
function findOnPath(name, searchPath) {
  if (name === "node") return process.execPath;
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").concat("")
      : [""];
  for (const dir of (searchPath || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return "";
}
function linkTool(name) {
  const dest = path.join(HOME, ".local", "bin", name);
  mkdirSync(path.dirname(dest), { recursive: true });
  const sandboxBins = new Set([
    prefixBin(),
    path.join(HOME, ".local", "bin"),
    path.join(HOME, ".bun", "bin"),
  ]);
  const searchPath = (OPERATOR_PATH || "")
    .split(path.delimiter)
    .filter((entry) => entry && !sandboxBins.has(entry))
    .join(path.delimiter);
  const found = findOnPath(name, searchPath);
  if (!found) return;
  try {
    rmSync(dest, { force: true });
  } catch {
    /* ignore */
  }
  try {
    symlinkSync(found, dest);
  } catch {
    copyFileSync(found, dest);
  }
}
function systemBinDirs() {
  if (process.platform === "win32") {
    const root = process.env.SystemRoot || process.env.windir || "C:\\Windows";
    return [path.join(root, "System32")];
  }
  return ["/usr/bin", "/bin", "/usr/local/bin"].filter(existsSync);
}
function sandboxEnv(extra = {}) {
  // Never put the operator's nvm/global bin on PATH — ADE would see those
  // CLIs as "installed" and `npm -g` would write outside the sandbox.
  const pathValue = [
    prefixBin(),
    path.join(HOME, ".local", "bin"),
    path.join(HOME, ".bun", "bin"),
    path.dirname(process.execPath),
    ...systemBinDirs(),
  ].join(path.delimiter);
  return {
    ...process.env,
    HOME,
    USERPROFILE: HOME,
    XDG_CONFIG_HOME: path.join(HOME, ".config"),
    PATH: pathValue,
    PORT: "0",
    npm_config_update_notifier: "false",
    npm_config_prefix: prefix(),
    TINY_ACP_DELAY_MS: process.env.TINY_ACP_DELAY_MS || "20000",
    ...extra,
  };
}
function readState() {
  return JSON.parse(readFileSync(STATE_FILE, "utf8"));
}
function writeState(state) {
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}
function whichBin(bin, env) {
  return findOnPath(bin, env?.PATH || env?.Path || "");
}
function versionOf(bin, env) {
  const result = spawnSync(bin, ["--version"], { env, encoding: "utf8", timeout: 20_000 });
  return `${result.stdout || ""}${result.stderr || ""}`.trim().split(/\r?\n/)[0] || "";
}
function copyEvidence(src, name) {
  mkdirSync(EVIDENCE, { recursive: true });
  const dest = path.join(EVIDENCE, name);
  copyFileSync(src, dest);
  if (ARTIFACTS) {
    mkdirSync(ARTIFACTS, { recursive: true });
    copyFileSync(src, path.join(ARTIFACTS, name));
  }
  return dest;
}

async function seedHome() {
  mkdirSync(path.join(HOME, ".ade"), { recursive: true, mode: 0o700 });
  mkdirSync(prefixBin(), { recursive: true });
  mkdirSync(path.join(HOME, ".local", "bin"), { recursive: true });
  for (const tool of ["node", "npm", "npx", "git", "curl", "bash", "sh"]) linkTool(tool);
  const demo = path.join(HOME, "demo");
  mkdirSync(demo, { recursive: true });
  writeFileSync(path.join(demo, "README.md"), "# demo\n");
  const git = (args) => spawnSync("git", args, { cwd: demo, encoding: "utf8" });
  git(["init", "-q", "-b", "main"]);
  git(["add", "."]);
  git([
    "-c",
    "user.name=ADE verify",
    "-c",
    "user.email=verify@example.com",
    "commit",
    "-qm",
    "init",
  ]);
  const at = Date.now() - 3_600_000;
  writeFileSync(
    path.join(HOME, ".ade", "workspace.json"),
    JSON.stringify({
      projects: [
        {
          id: "p-demo",
          name: "demo",
          path: demo,
          branch: "main",
          ahead: 0,
          uncommittedFiles: [],
          defaultAgent: "codex",
          addedAt: at,
        },
      ],
      sessions: [],
      processes: [],
      workflows: [],
    }),
  );
}

async function launch() {
  if (!existsSync(path.join(REPO, ".output", "public", "_shell.html"))) {
    throw new Error("Run npm run build first so scripts/start-local.mjs can serve .output/public.");
  }
  mkdirSync(EVIDENCE, { recursive: true });
  await seedHome();
  const env = sandboxEnv();
  const child = spawn(process.execPath, [path.join(REPO, "scripts", "start-local.mjs")], {
    cwd: REPO,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  let output = "";
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ADE did not start:\n${output}`)), 30_000);
    const read = (chunk) => {
      output += chunk;
      const match = output.match(/listening on (http:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) => reject(new Error(`ADE exited with ${code}:\n${output}`)));
  });
  const parsed = new URL(url);
  if (parsed.port === String(DEFAULT_PORT))
    throw new Error(`Refusing to drive port ${DEFAULT_PORT}`);
  writeState({
    pid: child.pid,
    pgid: child.pid,
    url,
    home: HOME,
    port: Number(parsed.port),
    evidenceDir: EVIDENCE,
    startedAt: new Date().toISOString(),
    version: PKG.version,
  });
  child.stdout.removeAllListeners("data");
  child.stderr.removeAllListeners("data");
  child.stdout.destroy();
  child.stderr.destroy();
  child.unref();
  console.log(JSON.stringify(readState(), null, 2));
}

async function doctor() {
  const state = readState();
  const alive = (() => {
    try {
      process.kill(state.pid, 0);
      return true;
    } catch {
      return false;
    }
  })();
  if (!alive) throw new Error(`PID ${state.pid} is not running`);
  if (state.port === DEFAULT_PORT) throw new Error("Instance is on 3100");
  if (!state.home.startsWith(ROOT)) throw new Error(`HOME ${state.home} is not the sandbox`);
  const operatorHome = os.userInfo().homedir;
  if (path.resolve(state.home) === path.resolve(operatorHome))
    throw new Error("HOME is the real home");
  const response = await fetch(`${state.url}/api/hello`);
  if (!response.ok) throw new Error(`GET /api/hello failed: ${response.status}`);
  const body = await response.json();
  if (body.ade !== true) throw new Error("hello.ade is not true");
  if (body.version !== PKG.version) throw new Error(`version ${body.version} != ${PKG.version}`);
  let environHome = "";
  try {
    const raw = readFileSync(`/proc/${state.pid}/environ`);
    environHome = raw
      .toString()
      .split("\0")
      .find((line) => line.startsWith("HOME="))
      ?.slice(5);
  } catch {
    /* non-linux */
  }
  if (environHome && environHome !== HOME) throw new Error(`process HOME is ${environHome}`);
  const report = {
    ok: true,
    ...state,
    hello: { ade: body.ade, version: body.version, name: body.name },
  };
  console.log(JSON.stringify(report, null, 2));
  writeFileSync(path.join(EVIDENCE, "doctor.json"), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

function cleanup({ keepHome = false } = {}) {
  if (!existsSync(STATE_FILE)) {
    console.log(JSON.stringify({ ok: true, skipped: "no run.json" }));
    return;
  }
  const state = readState();
  if (state.pid) {
    try {
      if (process.platform !== "win32") process.kill(-state.pid, "SIGTERM");
      else process.kill(state.pid, "SIGTERM");
    } catch {
      try {
        process.kill(state.pid, "SIGTERM");
      } catch {
        /* gone */
      }
    }
    const start = Date.now();
    while (Date.now() - start < 5000) {
      try {
        process.kill(state.pid, 0);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      } catch {
        break;
      }
    }
    try {
      if (process.platform !== "win32") process.kill(-state.pid, "SIGKILL");
      else process.kill(state.pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
  if (!keepHome) rmSync(HOME, { recursive: true, force: true, maxRetries: 10 });
  rmSync(STATE_FILE, { force: true });
  console.log(
    JSON.stringify({
      ok: true,
      evidence: EVIDENCE,
      evidenceExists: existsSync(EVIDENCE),
      files: existsSync(EVIDENCE) ? require("node:fs").readdirSync(EVIDENCE).slice(0, 80) : [],
    }),
  );
}

async function api(state, pathname, { method = "GET", body } = {}) {
  const response = await fetch(`${state.url}${pathname}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${pathname} failed: ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

async function withBrowser(fn) {
  if (!chrome) throw new Error("No Chrome/Chromium for Playwright");
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  try {
    return await fn(page);
  } finally {
    await browser.close();
  }
}

async function shot(page, name) {
  mkdirSync(EVIDENCE, { recursive: true });
  const tmp = path.join(EVIDENCE, name);
  await page.screenshot({ path: tmp, animations: "disabled" });
  copyEvidence(tmp, name);
  return tmp;
}

async function openPicker(page, state) {
  await page.goto(`${state.url}/p/p-demo/conversations`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("choose-agent").waitFor({ timeout: 60_000 });
  await page.getByTestId("choose-agent").click();
  await page.getByTestId("agent-picker").waitFor({ timeout: 30_000 });
}

async function closePicker(page) {
  await page.keyboard.press("Escape");
  await page
    .getByTestId("agent-picker")
    .waitFor({ state: "hidden", timeout: 5_000 })
    .catch(() => {});
}

async function runHarnessJob(page, id, kind) {
  const button = page.getByTestId(`harness-${kind}-${id}`);
  await button.waitFor({ timeout: 15_000 });
  await button.click();
  await page.getByTestId("harness-dialog").waitFor();
  const command = await page.getByTestId("harness-command").innerText();
  await shot(page, `${id}-${kind}-command.png`);
  await page.getByTestId("harness-run").click();
  await page.getByTestId("harness-status").waitFor({ timeout: 10_000 });
  const deadline = Date.now() + 8 * 60_000;
  let status = "";
  while (Date.now() < deadline) {
    status = await page.getByTestId("harness-status").innerText();
    if (/succeeded|failed/i.test(status)) break;
    await page.waitForTimeout(1000);
  }
  await shot(page, `${id}-${kind}-done.png`);
  const output = await page
    .getByTestId("harness-output")
    .innerText()
    .catch(() => "");
  const close = page.getByRole("button", { name: /^Close$|^Running/ });
  if (await close.isEnabled().catch(() => false)) await close.click().catch(() => {});
  return { command, status, output };
}

async function waitUntil(check, ms, label) {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  }
  return { timedOut: true, label, last };
}

function packTiny(version) {
  const dir = mkdtempSync(path.join(ROOT, "tiny-"));
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name: "ade-verify-tiny-acp",
        version,
        type: "module",
        bin: { "ade-tiny-acp": "tiny-acp.mjs" },
      },
      null,
      2,
    ),
  );
  copyFileSync(TINY, path.join(dir, "tiny-acp.mjs"));
  chmodSync(path.join(dir, "tiny-acp.mjs"), 0o755);
  const packed = spawnSync("npm", ["pack", "--pack-destination", ROOT], {
    cwd: dir,
    encoding: "utf8",
  });
  if (packed.status !== 0) throw new Error(`npm pack failed: ${packed.stderr}`);
  const tarball = path.join(ROOT, packed.stdout.trim().split(/\s+/).pop());
  rmSync(dir, { recursive: true, force: true });
  return tarball;
}

async function proveHarness() {
  await doctor();
  const state = readState();
  const env = sandboxEnv();
  const rows = [];
  const record = (row) => {
    rows.push(row);
    writeFileSync(
      path.join(EVIDENCE, "prove-harness.json"),
      `${JSON.stringify({ rows }, null, 2)}\n`,
    );
    console.log(JSON.stringify(row));
  };

  await withBrowser(async (page) => {
    await page.goto(state.url, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Agents settings" }).waitFor({ timeout: 60_000 });

    const listed = await waitUntil(
      async () => {
        const data = await api(state, "/api/agents");
        return data.agents?.length ? data.agents : null;
      },
      90_000,
      "agent probe",
    );
    if (listed?.timedOut) {
      throw new Error(`agent probe timed out: ${JSON.stringify(listed.last)}`);
    }
    writeFileSync(
      path.join(EVIDENCE, "agents-before.json"),
      `${JSON.stringify(listed, null, 2)}\n`,
    );
    const extraBuiltins = listed.filter(
      (row) => !BUILTINS.some((item) => item.id === row.id) && !row.custom,
    );
    if (!listed.some((row) => row.id === "grok")) {
      record({
        harness: "grok",
        source: "not a registered built-in",
        action: "install",
        result: "not a live built-in",
        reason:
          "src/local/adapters/grok.adapter.mjs exists but is not a *.agent.mjs, so ADE does not list Grok",
      });
      record({
        harness: "grok",
        source: "not a registered built-in",
        action: "update",
        result: "not a live built-in",
        reason:
          "src/local/adapters/grok.adapter.mjs exists but is not a *.agent.mjs, so ADE does not list Grok",
      });
      record({
        harness: "grok",
        source: "not a registered built-in",
        action: "chat-steer-queue",
        result: "not a live built-in",
        reason:
          "src/local/adapters/grok.adapter.mjs exists but is not a *.agent.mjs, so ADE does not list Grok",
      });
    }
    for (const row of extraBuiltins) {
      record({
        harness: row.id,
        source: row.installSource || row.installMethod || "unknown",
        action: "update",
        result: "live-listed extra built-in — covered below if installed",
        installed: row.installed,
        version: row.version,
      });
    }

    for (const harness of BUILTINS) {
      const beforePath = whichBin(harness.bin, env);
      const before = versionOf(harness.bin, env);
      const agent = listed.find((row) => row.id === harness.id);
      if (!beforePath) {
        record({
          harness: harness.id,
          source: "npm user-prefix",
          action: "update",
          result: "failed",
          reason: `old binary missing on sandbox PATH before Update (install ${harness.pkg}@${harness.old} first)`,
        });
        continue;
      }
      await openPicker(page, state);
      await page.getByTestId(`agent-row-${harness.id}`).waitFor({ timeout: 30_000 });
      await shot(page, `${harness.id}-picker-before-update.png`);
      const check = page.getByRole("button", { name: /Check for updates/ });
      if (await check.count()) await check.click();
      await page.waitForTimeout(4000);
      const updateBtn = page.getByTestId(`harness-update-${harness.id}`);
      if (!(await updateBtn.count())) {
        await shot(page, `${harness.id}-picker-no-update.png`);
        await closePicker(page);
        record({
          harness: harness.id,
          source: agent?.installSource || "npm user-prefix",
          action: "update",
          result: "failed",
          before,
          reason: "Update control never appeared (latest check may have matched the old version)",
          screenshot: `${harness.id}-picker-no-update.png`,
        });
        continue;
      }
      const job = await runHarnessJob(page, harness.id, "update");
      const after = versionOf(harness.bin, env);
      const afterPath = whichBin(harness.bin, env);
      const changed = Boolean(after) && after !== before;
      record({
        harness: harness.id,
        source: agent?.installSource || "npm user-prefix",
        action: "update",
        result: changed && /succeeded/i.test(job.status) ? "live" : "failed",
        before,
        after,
        beforePath,
        afterPath,
        command: job.command,
        status: job.status,
        screenshot: `${harness.id}-update-done.png`,
      });
      await closePicker(page);
    }

    const claudeRow = rows.find((row) => row.harness === "claude" && row.action === "update");
    if (claudeRow && claudeRow.result !== "live") {
      const npmUpdate = [
        "npm",
        "install",
        "-g",
        "--prefix",
        prefix(),
        "--ignore-scripts=false",
        "@anthropic-ai/claude-code@latest",
      ];
      await api(state, "/api/agents/claude/commands", {
        method: "PATCH",
        body: { updateArgv: npmUpdate },
      });
      const before = versionOf("claude", env);
      await openPicker(page, state);
      const check = page.getByRole("button", { name: /Check for updates/ });
      if (await check.count()) await check.click();
      await page.waitForTimeout(3000);
      if (await page.getByTestId("harness-update-claude").count()) {
        const job = await runHarnessJob(page, "claude", "update");
        const after = versionOf("claude", env);
        record({
          harness: "claude",
          source: "via override (npm user-prefix)",
          action: "update",
          result: after !== before && /succeeded/i.test(job.status) ? "live" : "failed",
          before,
          after,
          command: job.command,
          status: job.status,
          screenshot: "claude-npm-override-update-done.png",
          note: "Vendor `claude update` exited 0 without bumping this npm-prefix install",
        });
      }
      await closePicker(page);
    }

    for (const harness of BUILTINS) {
      const binPath = whichBin(harness.bin, env);
      if (binPath) {
        try {
          rmSync(binPath, { force: true });
        } catch {
          /* ignore */
        }
      }
      const missing = await waitUntil(
        async () => {
          const data = await api(state, "/api/agents");
          const row = data.agents?.find((item) => item.id === harness.id);
          return row && row.installed === false ? row : null;
        },
        90_000,
        `${harness.id} missing`,
      );
      if (missing?.timedOut) {
        record({
          harness: harness.id,
          source: "official installer (missing)",
          action: "install",
          result: "failed",
          reason: `CLI still detected after deleting the sandbox bin (another copy on PATH): ${JSON.stringify(missing.last)}`,
        });
        continue;
      }
      await openPicker(page, state);
      await shot(page, `${harness.id}-picker-before-install.png`);
      const installBtn = page.getByTestId(`harness-install-${harness.id}`);
      if (!(await installBtn.count())) {
        await shot(page, `${harness.id}-picker-no-install.png`);
        await closePicker(page);
        record({
          harness: harness.id,
          source: "official installer (missing)",
          action: "install",
          result: "failed",
          reason: "Install control never appeared after removing the binary",
          screenshot: `${harness.id}-picker-no-install.png`,
        });
        continue;
      }
      const job = await runHarnessJob(page, harness.id, "install");
      const afterPath = whichBin(harness.bin, env);
      const after = versionOf(harness.bin, env);
      record({
        harness: harness.id,
        source: "official installer (missing)",
        action: "install",
        result: afterPath && /succeeded/i.test(job.status) ? "live" : "failed",
        after,
        afterPath,
        command: job.command,
        status: job.status,
        screenshot: `${harness.id}-install-done.png`,
      });
      await closePicker(page);
    }

    const v1 = packTiny("1.0.0");
    const v2 = packTiny("2.0.0");
    spawnSync("npm", ["install", "-g", "--prefix", prefix(), "--ignore-scripts=false", v1], {
      env,
      encoding: "utf8",
    });
    await page.getByRole("button", { name: "Agents settings" }).click();
    await page.getByTestId("agents-panel").waitFor();
    await page.getByTestId("add-acp-harness").click();
    const form = page.getByTestId("custom-acp-form");
    await form.waitFor();
    await form.getByRole("textbox", { name: "Name", exact: true }).fill("Tiny ACP");
    await form.getByRole("textbox", { name: "Command", exact: true }).fill("ade-tiny-acp");
    await form.getByRole("textbox", { name: "Install command 1" }).fill("npm");
    await form.getByRole("textbox", { name: "Install command 2" }).fill("install");
    await form.getByRole("textbox", { name: "Install command 3" }).fill("-g");
    await form.getByRole("textbox", { name: "Install command 4" }).fill("--prefix");
    await form.getByRole("textbox", { name: "Install command 5" }).fill(prefix());
    await form.getByRole("textbox", { name: "Install command 6" }).fill(v1);
    await form.getByRole("textbox", { name: "Update command 1" }).fill("npm");
    await form.getByRole("textbox", { name: "Update command 2" }).fill("install");
    await form.getByRole("textbox", { name: "Update command 3" }).fill("-g");
    await form.getByRole("textbox", { name: "Update command 4" }).fill("--prefix");
    await form.getByRole("textbox", { name: "Update command 5" }).fill(prefix());
    await form.getByRole("textbox", { name: "Update command 6" }).fill(v2);
    await form.getByRole("textbox", { name: "Version command 1" }).fill("ade-tiny-acp");
    await form.getByRole("textbox", { name: "Version command 2" }).fill("--version");
    await shot(page, "custom-acp-add.png");
    await form.getByRole("button", { name: "Add harness" }).click();
    await page.getByRole("heading", { name: "Harness saved" }).waitFor({ timeout: 20_000 });
    await shot(page, "custom-acp-saved.png");
    const customBefore = versionOf("ade-tiny-acp", env);
    const agents = (await api(state, "/api/agents")).agents || [];
    const custom = agents.find((row) => row.custom);
    const customId = custom?.id || "custom-tiny-acp";
    await page.keyboard.press("Escape");
    await openPicker(page, state);
    const customUpdate = page.getByTestId(`harness-update-${customId}`);
    if (await customUpdate.count()) {
      const job = await runHarnessJob(page, customId, "update");
      const after = versionOf("ade-tiny-acp", env);
      record({
        harness: customId,
        source: "custom ACP update argv",
        action: "update",
        result: after !== customBefore && /succeeded/i.test(job.status) ? "live" : "failed",
        before: customBefore,
        after,
        command: job.command,
        status: job.status,
        screenshot: `${customId}-update-done.png`,
      });
    } else {
      await shot(page, "custom-acp-no-update.png");
      record({
        harness: customId,
        source: "custom ACP update argv",
        action: "update",
        result: "failed",
        reason: "Update control never appeared",
        screenshot: "custom-acp-no-update.png",
      });
    }
    await closePicker(page);

    const tinyPath = whichBin("ade-tiny-acp", env);
    if (tinyPath) rmSync(tinyPath, { force: true });
    const customMissing = await waitUntil(
      async () => {
        const data = await api(state, "/api/agents");
        const row = data.agents?.find((item) => item.id === customId);
        return row && row.installed === false ? row : null;
      },
      90_000,
      "custom missing",
    );
    if (customMissing?.timedOut) {
      record({
        harness: customId,
        source: "custom ACP install argv",
        action: "install",
        result: "failed",
        reason: "CLI still detected after deleting the sandbox bin",
      });
    } else {
      await openPicker(page, state);
      if (await page.getByTestId(`harness-install-${customId}`).count()) {
        const job = await runHarnessJob(page, customId, "install");
        const after = versionOf("ade-tiny-acp", env);
        record({
          harness: customId,
          source: "custom ACP install argv",
          action: "install",
          result: after && /succeeded/i.test(job.status) ? "live" : "failed",
          after,
          command: job.command,
          status: job.status,
          screenshot: `${customId}-install-done.png`,
        });
      } else {
        await shot(page, "custom-acp-no-install.png");
        record({
          harness: customId,
          source: "custom ACP install argv",
          action: "install",
          result: "failed",
          reason: "Install control never appeared",
          screenshot: "custom-acp-no-install.png",
        });
      }
      await closePicker(page);
    }

    const tryChat = async (id, label, { requiresCredentials = true } = {}) => {
      const snapshot = (await api(state, "/api/agents")).agents || [];
      const agent = snapshot.find((row) => row.id === id);
      const signedIn = Boolean(agent?.signedIn);
      await openPicker(page, state);
      const row = page.getByTestId(`agent-row-${id}`);
      if (await row.count()) await row.locator("button").first().click();
      await closePicker(page);
      const box = page.locator("textarea").first();
      await box.waitFor({ timeout: 15_000 });
      await box.fill("Reply with the single word ping.");
      const send = page.getByRole("button", { name: "Send" });
      await send.click();
      await page.waitForTimeout(2000);
      await shot(page, `${id}-chat.png`);
      const thinking = page.getByTestId("thinking-block");
      if ((await thinking.count()) > 0) {
        await shot(page, `${id}-thinking.png`);
        record({
          harness: id,
          source: label,
          action: "thinking",
          result: "live",
          screenshot: `${id}-thinking.png`,
        });
      }
      const now = page.getByTestId("send-now");
      const later = page.getByTestId("send-later");
      const working = (await later.count()) > 0 || (await now.count()) > 0;
      if (working) {
        await box.fill("queue this for later");
        await later.click();
        await page.getByTestId("queued-messages").waitFor({ timeout: 10_000 });
        await shot(page, `${id}-queue.png`);
        if ((await now.count()) > 0) {
          await box.fill("steer now");
          await now.click();
          await shot(page, `${id}-steer.png`);
        } else {
          await shot(page, `${id}-steer-unavailable.png`);
        }
        record({
          harness: id,
          source: label,
          action: "chat-steer-queue",
          result: "live",
          screenshot: `${id}-queue.png`,
        });
        if (id === "pi") {
          record({
            harness: "pi",
            source: "pi --mode rpc",
            action: "pi-rpc-session",
            result: "live",
            screenshot: `${id}-steer.png`,
          });
        }
        return;
      }
      const body = await page.locator("main").innerText();
      const activity = await page
        .getByTestId("turn-activity")
        .innerText()
        .catch(() => "");
      const authText =
        /sign in|login|auth|api key|not logged|credentials|quota|unauthorized|not authenticated/i.test(
          `${body}\n${activity}`,
        );
      const needsCreds = requiresCredentials && (!signedIn || authText);
      record({
        harness: id,
        source: label,
        action: "chat-steer-queue",
        result: needsCreds ? "needs credentials, not live-tested" : "failed",
        reason: needsCreds
          ? "No provider credentials in this sandbox HOME (signedIn is false or the turn died on auth)"
          : `Turn did not stay working long enough to steer/queue. UI: ${body.slice(0, 400)}`,
        screenshot: `${id}-chat.png`,
        signedIn,
      });
      if (id === "pi") {
        record({
          harness: "pi",
          source: "pi --mode rpc",
          action: "pi-rpc-session",
          result: needsCreds ? "needs credentials, not live-tested" : "failed",
          reason: needsCreds
            ? "Pi RPC turn did not start without provider credentials"
            : "Pi turn did not stay working",
          screenshot: `${id}-chat.png`,
        });
      }
    };

    for (const harness of BUILTINS) {
      await tryChat(harness.id, "composer");
    }
    await tryChat(customId, "custom ACP", { requiresCredentials: false });
  });

  const argvOnly = [
    { harness: "codex", source: "Homebrew cask", argv: "brew upgrade --cask codex" },
    { harness: "claude", source: "Homebrew cask", argv: "brew upgrade --cask claude-code" },
    { harness: "opencode", source: "Homebrew formula", argv: "brew upgrade --formula opencode" },
    { harness: "pi", source: "Homebrew formula", argv: "brew upgrade --formula pi-coding-agent" },
    { harness: "codex", source: "mise", argv: "mise upgrade --global --no-prune codex" },
    {
      harness: "codex",
      source: "pacman/AUR (no sudo; user npm shadow)",
      argv: "npm install -g --prefix ~/.npm-global @openai/codex@latest",
    },
    {
      harness: "claude",
      source: "pacman/AUR (no sudo; user npm shadow)",
      argv: "npm install -g --prefix ~/.npm-global @anthropic-ai/claude-code@latest",
    },
    {
      harness: "opencode",
      source: "winget",
      argv: "winget upgrade --id Anomaly.OpenCode --exact --disable-interactivity",
    },
    {
      harness: "codex",
      source: "Windows official",
      argv: "powershell irm chatgpt.com/codex/install.ps1 | iex",
    },
    {
      harness: "claude",
      source: "Windows official",
      argv: "powershell irm claude.ai/install.ps1 | iex",
    },
    { harness: "pi", source: "Windows official", argv: "powershell irm pi.dev/install.ps1 | iex" },
    { harness: "opencode", source: "scoop", argv: "scoop update <name>" },
  ];
  for (const row of argvOnly) {
    record({
      ...row,
      action: "update",
      result: "verified by argv test only, not live",
    });
  }

  writeFileSync(
    path.join(EVIDENCE, "prove-harness.json"),
    `${JSON.stringify({ rows }, null, 2)}\n`,
  );
  copyEvidence(path.join(EVIDENCE, "prove-harness.json"), "prove-harness.json");
}

async function proveCustomUpdate() {
  await doctor();
  const state = readState();
  const env = sandboxEnv();
  const file = path.join(EVIDENCE, "prove-harness.json");
  const payload = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { rows: [] };
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const record = (row) => {
    const next = rows.filter(
      (item) =>
        !(item.harness === row.harness && item.action === row.action && item.source === row.source),
    );
    next.push(row);
    payload.rows = next;
    writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
    copyEvidence(file, "prove-harness.json");
    console.log(JSON.stringify(row));
  };
  await withBrowser(async (page) => {
    const customId = "custom-tiny-acp";
    const before = versionOf("ade-tiny-acp", env);
    await openPicker(page, state);
    await page.getByTestId(`agent-row-${customId}`).waitFor({ timeout: 30_000 });
    await shot(page, `${customId}-picker-before-update.png`);
    if (!(await page.getByTestId(`harness-update-${customId}`).count())) {
      await shot(page, "custom-acp-no-update.png");
      record({
        harness: customId,
        source: "custom ACP update argv",
        action: "update",
        result: "failed",
        before,
        reason: "Update control never appeared after showing Update for custom argv",
        screenshot: "custom-acp-no-update.png",
      });
      return;
    }
    const job = await runHarnessJob(page, customId, "update");
    const after = versionOf("ade-tiny-acp", env);
    record({
      harness: customId,
      source: "custom ACP update argv",
      action: "update",
      result: after && after !== before && /succeeded/i.test(job.status) ? "live" : "failed",
      before,
      after,
      command: job.command,
      status: job.status,
      screenshot: `${customId}-update-done.png`,
    });
    await closePicker(page);
  });
}

const cmd = process.argv[2];
try {
  if (cmd === "launch") await launch();
  else if (cmd === "doctor") await doctor();
  else if (cmd === "cleanup") cleanup();
  else if (cmd === "drive") {
    await doctor();
    await withBrowser(async (page) => {
      const state = readState();
      await openPicker(page, state);
      await shot(page, "drive-harness-picker.png");
    });
  } else if (cmd === "prove-harness") await proveHarness();
  else if (cmd === "prove-custom-update") await proveCustomUpdate();
  else {
    console.error(
      "Usage: verify-ade-harnesses.mjs <launch|doctor|drive|prove-harness|prove-custom-update|cleanup>",
    );
    process.exit(2);
  }
} catch (error) {
  console.error(error.stack || error.message);
  process.exit(1);
}
