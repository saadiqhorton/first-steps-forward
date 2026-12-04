// The right pane opened at the bottom ("the wrong way") whenever the window was under 1024 CSS
// px, though the conversation (480px) and the pane (300px) fit side by side well below that.
// ADE Desktop loses width to its server rail, and Windows scaling or a snapped window takes the
// rest, so there it opened at the bottom and flipped sides on resize. Real browser, real widths.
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
const PROJECT = "p-dock";

/** Starts the built ADE on a free port with HOME in a temp folder, never ~/.ade. */
async function startAde(t) {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "ade-right-pane-dock-"));
  const home = path.join(sandbox, "home");
  const project = path.join(sandbox, "demo");
  await mkdir(path.join(home, ".ade"), { recursive: true });
  await mkdir(project);
  await writeFile(
    path.join(home, ".ade", "workspace.json"),
    JSON.stringify({
      projects: [
        {
          id: PROJECT,
          name: "demo",
          path: project,
          defaultAgent: "codex",
          addedAt: Date.now(),
          uncommittedFiles: [],
        },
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
  "The right pane stays on the right wherever it fits, and only drops to the bottom when it can't",
  { skip: !existsSync(executablePath) || !existsSync(built) },
  async (t) => {
    const url = await startAde(t);
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      // A laptop at 150% scaling or zoom: ADE Desktop's view is well under 1024 CSS px.
      args: ["--no-sandbox", "--force-device-scale-factor=1.5"],
    });
    t.after(() => browser.close());
    /** Waits for the pane at `want`, then checks it settled there (the first render assumes a wide window). */
    const dockAt = async (width, want) => {
      const page = await browser.newPage({ viewport: { width, height: 700 } });
      await page.goto(`${url}/p/${PROJECT}/conversations`, { waitUntil: "load" });
      await page.waitForFunction(() => !document.documentElement.dataset.shellBoot);
      const side = page.getByRole("button", { name: /^(Hide|Show) right pane$/ });
      const bottom = page.getByRole("button", { name: /^(Hide|Show) bottom panel$/ });
      const [target, other] = want === "side" ? [side, bottom] : [bottom, side];
      const arrived = await target
        .first()
        .waitFor({ timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      await page.waitForTimeout(500);
      const settled = arrived && (await target.count()) === 1 && (await other.count()) === 0;
      await page.close();
      return settled ? want : `not ${want}`;
    };
    // ADE Desktop beside its server rail, a Windows window snapped to half a screen, 90% zoom: all fit.
    assert.equal(
      await dockAt(933, "side"),
      "side",
      "933 CSS px has room for the conversation and the pane",
    );
    assert.equal(await dockAt(840, "side"), "side", "840 CSS px still fits both minimum widths");
    assert.equal(
      await dockAt(700, "bottom"),
      "bottom",
      "a phone-sized window docks it at the bottom",
    );
  },
);
