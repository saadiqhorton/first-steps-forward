// ADE Desktop's own update, against a real generic feed on an ephemeral port (electron-updater
// itself runs; only the final quit-and-install is stubbed and counted).
import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startUpdateFeed, type Feed } from "../test/fixtures/update-feed.ts";
import { DESKTOP, launch, main, tmpRoot, type Launched } from "./helpers.ts";

let l: Launched | null = null;
let feed: Feed | null = null;
test.afterEach(async () => {
  await l?.close();
  await feed?.close();
  l = null;
  feed = null;
});

// Pretend to be an AppImage (its path is only read by the updater; nothing is ever run).
const FORCED = { ADE_DESKTOP_E2E_INSTALL: "appimage", APPIMAGE: path.join(DESKTOP, "..", "test-tmp", "never-run.AppImage") };

test("an install that can't update says how to update and has no update buttons", async () => {
  l = await launch();
  await l.shell.getByRole("button", { name: "About and updates" }).click();
  const panel = l.shell.locator("[data-role=about]");
  await expect(panel.locator("[data-role=about-version]")).toContainText("Version ");
  await expect(panel.locator("[data-role=updates-unavailable]")).toContainText("Development build: update it with git pull");
  await expect(panel.getByRole("checkbox", { name: /Check for updates automatically/ })).toBeChecked();
  for (const role of ["updates-check", "updates-download", "updates-install"]) await expect(panel.locator(`[data-role=${role}]`)).toHaveCount(0);
  await l.shell.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("no update source configured is said honestly, with nothing to press", async () => {
  l = await launch({ env: FORCED });
  await l.shell.getByRole("button", { name: "About and updates" }).click();
  const panel = l.shell.locator("[data-role=about]");
  await expect(panel.locator("[data-role=updates-status]")).toHaveText("No update source configured.");
  await expect(panel.locator("[data-role=updates-check]")).toHaveCount(0);
});

test("check, version available with notes, download with progress, restart to update", async () => {
  feed = await startUpdateFeed();
  l = await launch({ env: { ...FORCED, ADE_DESKTOP_UPDATE_URL: feed.url } });
  await l.shell.getByRole("button", { name: "About and updates" }).click();
  const panel = l.shell.locator("[data-role=about]");
  const status = panel.locator("[data-role=updates-status]");
  // A feed that isn't the built-in one is asked about first: nothing is fetched until then.
  await expect(status).toHaveText(`Updates will come from ${new URL(feed.url).host}.`);
  expect(feed.hits).toEqual([]);
  await expect(panel.locator("[data-role=updates-check]")).toHaveCount(0);
  await panel.getByRole("button", { name: `Allow updates from ${new URL(feed.url).host}` }).click();
  // The check that follows found it; nothing was downloaded.
  await expect(status).toHaveText("Version 9.9.9 is available.");
  await expect(panel.locator("[data-role=updates-notes]")).toContainText("Faster start.");
  await expect(panel.locator("[data-role=updates-notes]")).toContainText("Fixes & polish");
  await expect(panel.locator("[data-role=updates-source]")).toContainText("127.0.0.1");
  expect(feed.hits.some((h) => h.includes("AppImage"))).toBe(false);
  const progress: number[] = [];
  await panel.getByRole("button", { name: "Download 9.9.9" }).click();
  await expect
    .poll(async () => {
      const text = (await status.textContent()) ?? "";
      const m = /Downloading 9\.9\.9… (\d+)%/.exec(text);
      if (m) progress.push(Number(m[1]));
      return text;
    }, { timeout: 30_000, intervals: [30] })
    .toMatch(/is ready/);
  expect(progress.some((p) => p > 0 && p < 100), `saw progress ${progress.join(",")}`).toBe(true);
  expect(await main(l.app, (api) => api.installCalls())).toBe(0);
  await panel.getByRole("button", { name: "Restart to update" }).click();
  await expect.poll(() => main(l!.app, (api) => api.installCalls())).toBe(1);
});

test("with automatic checks off, nothing is fetched until the feed host is confirmed; the choice is saved", async () => {
  feed = await startUpdateFeed();
  const root = tmpRoot();
  mkdirSync(path.join(root, "u"), { recursive: true });
  writeFileSync(path.join(root, "u", "settings.json"), JSON.stringify({ autoUpdate: false }));
  l = await launch({ root, env: { ...FORCED, ADE_DESKTOP_UPDATE_URL: feed.url } });
  await l.shell.getByRole("button", { name: "About and updates" }).click();
  const panel = l.shell.locator("[data-role=about]");
  const toggle = panel.getByRole("checkbox", { name: /Check for updates automatically/ });
  await expect(toggle).not.toBeChecked();
  expect(feed.hits).toEqual([]);
  await panel.getByRole("button", { name: `Allow updates from ${new URL(feed.url).host}` }).click();
  await expect(panel.locator("[data-role=updates-status]")).toHaveText("Version 9.9.9 is available.");
  // Confirmed once per host: it is remembered, and automatic checks stay off.
  expect(JSON.parse(readFileSync(path.join(root, "u", "settings.json"), "utf8"))).toMatchObject({ autoUpdate: false, confirmedFeeds: [new URL(feed.url).host] });
  // Switching it on checks right away and is written to settings.json.
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(JSON.parse(readFileSync(path.join(root, "u", "settings.json"), "utf8"))).toMatchObject({ autoUpdate: true });
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  expect(JSON.parse(readFileSync(path.join(root, "u", "settings.json"), "utf8"))).toMatchObject({ autoUpdate: false });
});
