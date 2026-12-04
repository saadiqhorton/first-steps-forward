// On Windows in ADE Desktop the right pane took ~98% of the window and its divider moved the
// wrong way after a drag. The old resize library worked in percentages of measured sizes and
// hit-tested the whole document; panes are now pixel-sized and the seam captures the pointer.
// This drives the built app with a real mouse: drags in both directions, the limits, a release
// outside the window, a reload, collapse and the bottom dock, at 100% and 150% scaling.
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
const PROJECT = "p-resize";
const MAIN_MIN = 480;
const RIGHT_MIN = 300;
const RAIL = 40;

/** Starts the built ADE on a free port with HOME in a temp folder, never ~/.ade. */
async function startAde(t) {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "ade-right-pane-resize-"));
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

/** Two frames: the drag commits on pointerup and React paints the committed size. */
const settle = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );

const geometry = (page) =>
  page.evaluate(() => {
    const rect = (id) => document.getElementById(id)?.getBoundingClientRect();
    const main = rect("shell-main");
    const right = rect("shell-right");
    const seam = rect("seam-shell-right");
    const list = rect("conversations-list");
    const listSeam = rect("seam-conversations-list");
    return {
      inner: window.innerWidth,
      main: main?.width ?? -1,
      mainHeight: main?.height ?? -1,
      right: right?.width ?? -1,
      rightHeight: right?.height ?? -1,
      seamX: seam ? seam.x + seam.width / 2 : -1,
      seamY: seam ? seam.y + seam.height / 2 : -1,
      seamTop: seam?.y ?? -1,
      seamHeight: seam?.height ?? -1,
      seamLeft: seam?.x ?? -1,
      seamWidth: seam?.width ?? -1,
      list: list?.width ?? -1,
      listSeamX: listSeam ? listSeam.x + listSeam.width / 2 : -1,
      listSeamTop: listSeam?.y ?? -1,
      listSeamHeight: listSeam?.height ?? -1,
    };
  });

async function openConversations(browser, url, viewport) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${url}/p/${PROJECT}/conversations`, { waitUntil: "load" });
  await ready(page);
  return { page, errors };
}

async function ready(page) {
  await page.waitForFunction(() => !document.documentElement.dataset.shellBoot);
  await page.locator("#seam-shell-right").waitFor({ timeout: 10_000 });
  // The pane is exact pixels once the dock is measured (the shell renders a % before that).
  await page.waitForFunction(() => {
    const style = document.getElementById("shell-right")?.style;
    return /px$/.test(style?.width || style?.height || "");
  });
  await page.locator("#conversations-list").waitFor({ state: "attached", timeout: 10_000 });
  await settle(page);
}

/** Drags the right pane's seam by `dx` from its centre line, away from the collapse button. */
async function dragSeam(page, dx) {
  const before = await geometry(page);
  const y = before.seamTop + before.seamHeight * 0.25;
  await page.mouse.move(before.seamX, y);
  await page.mouse.down();
  await page.mouse.move(before.seamX + dx, y, { steps: 12 });
  await page.mouse.up();
  await settle(page);
  return { before, after: await geometry(page), releasedAt: before.seamX + dx };
}

async function scenario(t, url, { scale, width, height }) {
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", `--force-device-scale-factor=${scale}`],
  });
  t.after(() => browser.close());
  const label = `${width}px @${scale}x`;
  const { page, errors } = await openConversations(browser, url, { width, height });
  const opened = await geometry(page);
  assert.ok(
    opened.main >= MAIN_MIN - 0.5,
    `${label}: opens with main ≥ 480: ${JSON.stringify(opened)}`,
  );
  assert.ok(opened.right >= RIGHT_MIN - 0.5, `${label}: opens with the pane ≥ 300`);

  // (a) Four drags in a row, alternating direction: the seam follows the pointer each time.
  for (const dx of [-200, -200, 300, -150]) {
    const { before, after, releasedAt } = await dragSeam(page, dx);
    const what = `${label}, drag ${dx}: ${JSON.stringify({ before, after, releasedAt })}`;
    const atMax = after.main <= MAIN_MIN + 1.5;
    const atMin = after.right <= RIGHT_MIN + 1.5;
    assert.ok(
      Math.abs(after.seamX - releasedAt) <= 2 || atMax || atMin,
      `seam under the pointer, ${what}`,
    );
    if (dx < 0) {
      assert.ok(
        after.right > before.right || (atMax && before.main <= MAIN_MIN + 1.5),
        `grew, ${what}`,
      );
    } else {
      assert.ok(
        after.right < before.right || (atMin && before.right <= RIGHT_MIN + 1.5),
        `shrank, ${what}`,
      );
    }
    assert.ok(after.main >= MAIN_MIN - 0.5, `main keeps its floor, ${what}`);
  }

  // (b) Far past the left edge the main column keeps 480 px.
  {
    const { after } = await dragSeam(page, 5 - (await geometry(page)).seamX);
    assert.ok(
      after.main >= MAIN_MIN - 0.5,
      `${label}: far left keeps main ≥ 480: ${JSON.stringify(after)}`,
    );
    assert.ok(
      after.main <= MAIN_MIN + 1.5,
      `${label}: far left reaches the limit: ${JSON.stringify(after)}`,
    );
  }
  // Released 200 px from the right edge the pane stops at its minimum...
  {
    const g = await geometry(page);
    const { after } = await dragSeam(page, g.inner - 200 - g.seamX);
    assert.ok(
      Math.abs(after.right - RIGHT_MIN) <= 1,
      `${label}: stops at 300: ${JSON.stringify(after)}`,
    );
  }
  // ...and released below half of it, it collapses to the rail.
  {
    const g = await geometry(page);
    const { after } = await dragSeam(page, g.inner - 5 - g.seamX);
    assert.ok(
      Math.abs(after.right - RAIL) <= 1,
      `${label}: collapses to the rail: ${JSON.stringify(after)}`,
    );
    await page.getByRole("button", { name: "Show right pane", exact: true }).waitFor();
    await page.getByRole("button", { name: "Show right pane", exact: true }).click();
    await settle(page);
    const shown = await geometry(page);
    assert.ok(
      Math.abs(shown.right - RIGHT_MIN) <= 1,
      `${label}: shows at its last width: ${JSON.stringify(shown)}`,
    );
  }

  // (c) A release outside the window ends the drag; moving back without a button changes nothing.
  {
    await dragSeam(page, -100);
    const g = await geometry(page);
    const y = Math.round(g.seamTop + g.seamHeight * 0.25);
    const cdp = await page.context().newCDPSession(page);
    const mouse = (params) => cdp.send("Input.dispatchMouseEvent", { modifiers: 0, ...params });
    await mouse({ type: "mouseMoved", x: g.seamX, y, button: "none", buttons: 0 });
    await mouse({ type: "mousePressed", x: g.seamX, y, button: "left", buttons: 1, clickCount: 1 });
    for (const x of [g.seamX - 100, g.seamX - 300, 20, -30])
      await mouse({ type: "mouseMoved", x, y, button: "left", buttons: 1 });
    await mouse({ type: "mouseReleased", x: -30, y, button: "left", buttons: 0, clickCount: 1 });
    await settle(page);
    const released = await geometry(page);
    for (const x of [-10, 100, g.seamX, g.inner - 50, g.inner - 200])
      await mouse({ type: "mouseMoved", x, y, button: "none", buttons: 0 });
    await delay(100);
    await settle(page);
    const later = await geometry(page);
    assert.ok(
      Math.abs(later.right - released.right) <= 0.5,
      `${label}: the width holds after a release outside: ${JSON.stringify({ released, later })}`,
    );
    assert.ok(released.main >= MAIN_MIN - 0.5, `${label}: main ≥ 480 after an outside release`);
    await cdp.detach();
  }

  // A drag that starts on the seam's collapse button resizes the pane and does not toggle it,
  // even when the first move jumps off the button.
  {
    const before = await geometry(page);
    const hide = page.getByRole("button", { name: "Hide right pane", exact: true });
    const box = await hide.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    // Two big steps: the first move already leaves the 20px button.
    await page.mouse.move(x + 80, y, { steps: 2 });
    await page.mouse.up();
    await settle(page);
    const after = await geometry(page);
    const what = `${label}: ${JSON.stringify({ before: before.right, after: after.right })}`;
    assert.ok(Math.abs(after.right - (before.right - 80)) <= 2, `drag from the button, ${what}`);
    assert.equal(await hide.count(), 1, `the drag did not collapse the pane, ${what}`);
  }

  // (d) The width survives a reload, and hiding then showing the pane restores it.
  {
    await dragSeam(page, 120);
    const before = await geometry(page);
    await page.reload({ waitUntil: "load" });
    await ready(page);
    const reloaded = await geometry(page);
    assert.ok(
      Math.abs(reloaded.right - before.right) <= 1,
      `${label}: reload keeps ${before.right}px, got ${reloaded.right}`,
    );
    await page.getByRole("button", { name: "Hide right pane", exact: true }).click();
    await settle(page);
    assert.ok(Math.abs((await geometry(page)).right - RAIL) <= 1, `${label}: hidden to the rail`);
    await page.getByRole("button", { name: "Show right pane", exact: true }).click();
    await settle(page);
    const restored = await geometry(page);
    assert.ok(
      Math.abs(restored.right - before.right) <= 1,
      `${label}: show restores ${before.right}px, got ${restored.right}`,
    );
  }
  assert.deepEqual(errors, [], `${label}: no page errors`);
  await page.close();

  // (e) Bottom dock: dragging the seam up grows the pane, and it follows the pointer.
  {
    const { page: bottom, errors: bottomErrors } = await openConversations(browser, url, {
      width: 700,
      height: 700,
    });
    await bottom.getByRole("button", { name: /^(Hide|Show) bottom panel$/ }).waitFor();
    await bottom.waitForFunction(() =>
      /px$/.test(document.getElementById("shell-right")?.style.height || ""),
    );
    await settle(bottom);
    const before = await geometry(bottom);
    const x = before.seamLeft + before.seamWidth * 0.25;
    await bottom.mouse.move(x, before.seamY);
    await bottom.mouse.down();
    await bottom.mouse.move(x, before.seamY - 100, { steps: 10 });
    await bottom.mouse.up();
    await settle(bottom);
    const after = await geometry(bottom);
    const what = `${label} bottom: ${JSON.stringify({ before, after })}`;
    assert.ok(after.rightHeight > before.rightHeight + 90, `dragging up grows the pane, ${what}`);
    assert.ok(Math.abs(after.seamY - (before.seamY - 100)) <= 2, `seam under the pointer, ${what}`);
    assert.ok(after.mainHeight >= 199.5, `main keeps 200px, ${what}`);
    assert.deepEqual(bottomErrors, [], `${label} bottom: no page errors`);
    await bottom.close();
  }
}

const skip = !existsSync(executablePath) || !existsSync(built);

test(
  "The right pane follows the pointer and keeps its limits (1856px, 100%)",
  { skip },
  async (t) => {
    const url = await startAde(t);
    await scenario(t, url, { scale: 1, width: 1856, height: 950 });
  },
);

test(
  "The right pane follows the pointer and keeps its limits (933px, 150%)",
  { skip },
  async (t) => {
    const url = await startAde(t);
    await scenario(t, url, { scale: 1.5, width: 933, height: 700 });
  },
);

test("The conversation list follows the pointer within its limits", { skip }, async (t) => {
  const url = await startAde(t);
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
  t.after(() => browser.close());
  const { page, errors } = await openConversations(browser, url, { width: 1856, height: 950 });
  const dragList = async (toX) => {
    const g = await geometry(page);
    const y = g.listSeamTop + g.listSeamHeight * 0.25;
    await page.mouse.move(g.listSeamX, y);
    await page.mouse.down();
    await page.mouse.move(toX, y, { steps: 10 });
    await page.mouse.up();
    await settle(page);
    return { before: g, after: await geometry(page) };
  };
  const start = await geometry(page);
  assert.ok(start.list >= 240 && start.list <= 440, `list opens within 240–440: ${start.list}`);
  for (const dx of [60, -40, 90]) {
    const g = await geometry(page);
    const { before, after } = await dragList(g.listSeamX + dx);
    const what = JSON.stringify({ dx, before: before.list, after: after.list });
    assert.ok(
      Math.abs(after.listSeamX - (before.listSeamX + dx)) <= 2,
      `list seam follows: ${what}`,
    );
    assert.ok(Math.abs(after.list - (before.list + dx)) <= 2, `list width follows: ${what}`);
  }
  const far = await dragList((await geometry(page)).inner - 300);
  assert.ok(Math.abs(far.after.list - 440) <= 1, `list stops at 440: ${far.after.list}`);
  const near = await dragList((await geometry(page)).listSeamX - 300);
  assert.ok(Math.abs(near.after.list - 240) <= 1, `list stops at 240: ${near.after.list}`);
  // Keyboard: arrows move the seam 16 px; a double-click returns to the default width.
  const seam = page.locator("#seam-conversations-list");
  await seam.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await settle(page);
  assert.ok(Math.abs((await geometry(page)).list - 272) <= 1, "two arrow presses add 32 px");
  assert.equal(await seam.getAttribute("aria-valuenow"), "272");
  const g = await geometry(page);
  await page.mouse.dblclick(g.listSeamX, g.listSeamTop + g.listSeamHeight * 0.25);
  await settle(page);
  assert.ok(Math.abs((await geometry(page)).list - start.list) <= 1, "double-click resets");
  assert.ok((await geometry(page)).right === start.right, "the shell pane did not move");
  assert.deepEqual(errors, []);
});
