// Zoomed in past ~140% on a laptop, the window is under 1024 CSS px and ADE docks its pane at the
// bottom. On full-width pages that pane and its resize seam are display:none, yet the resize
// library still hit-tested the seam as a 0×0 box at the top-left, and its zone swallowed
// pointerdown on the top bar: the project menu never opened, so no project could be entered.
// This drives the built app with a real mouse at a real zoom.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const executablePath = process.env.ADE_TEST_CHROMIUM || "/usr/bin/chromium";
const built = path.resolve(".output/public/_shell.html");
const PROJECT = "p-zoom";

/** Starts the built ADE on a free port with HOME in a temp folder, never ~/.ade. */
async function startAde(t) {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "ade-projects-menu-"));
  const home = path.join(sandbox, "home");
  const project = path.join(sandbox, "demo");
  await mkdir(path.join(home, ".ade"), { recursive: true });
  await mkdir(project);
  await writeFile(
    path.join(home, ".ade", "workspace.json"),
    JSON.stringify({
      projects: [
        { id: PROJECT, name: "demo", path: project, defaultAgent: "codex", addedAt: Date.now() },
      ],
      sessions: [],
      processes: [],
    }),
  );
  // A fresh probe result, so ADE never runs the real agent CLIs on this machine.
  await writeFile(
    path.join(home, ".ade", "agents-status.json"),
    JSON.stringify({ fetchedAt: Date.now(), agents: [] }),
  );
  const child = spawn(process.execPath, [path.resolve("scripts/start-local.mjs")], {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  t.after(async () => {
    if (child.exitCode === null) {
      const signal = (name) =>
        process.platform === "win32" ? child.kill(name) : process.kill(-child.pid, name);
      signal("SIGTERM");
      if ((await Promise.race([exited, delay(5_000).then(() => false)])) === false) {
        signal("SIGKILL");
        await exited;
      }
    }
    await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return new Promise((resolve, reject) => {
    let output = "";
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
}

test(
  "The project menu opens and enters a project from every full-width page when zoomed in",
  { skip: !existsSync(executablePath) || !existsSync(built) },
  async (t) => {
    const url = await startAde(t);
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      // 1400px of screen at 150% zoom: 933 CSS px, below the 1024px desktop layout.
      args: ["--no-sandbox", "--force-device-scale-factor=1.5"],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 933, height: 600 } });
    const routes = [
      "/workspace/projects",
      "/workspace/inbox",
      "/workspace/connectors",
      "/workspace/customize",
      `/p/${PROJECT}/workflows`,
      `/p/${PROJECT}/skills`,
      `/p/${PROJECT}/processes`,
    ];
    const failures = [];
    for (const route of routes) {
      // Not networkidle: the app keeps a live event stream open.
      await page.goto(url + route, { waitUntil: "load" });
      // The top bar is in the prerendered shell; the shell clears its boot marker once React
      // runs, and a click before that would be lost whatever the bug.
      await page.waitForFunction(() => !document.documentElement.dataset.shellBoot);
      await page.getByRole("button", { name: "Projects menu" }).click();
      const item = page.getByRole("menuitem", { name: /^demo\b/ });
      const opened = await item
        .waitFor({ timeout: 2_000 })
        .then(() => true)
        .catch(() => false);
      if (!opened) {
        failures.push(`${route}: the project menu did not open`);
        continue;
      }
      await item.click();
      await page.waitForURL(`**/p/${PROJECT}/conversations`, { timeout: 5_000 }).catch(() => {});
      if (!page.url().endsWith(`/p/${PROJECT}/conversations`))
        failures.push(`${route}: choosing the project stayed on ${page.url()}`);
    }
    assert.deepEqual(failures, []);
  },
);
