// Boots the packaged Linux app (npm run dist:linux first). Skipped when it isn't built.
// HOME, XDG folders, TMPDIR and userData are all under the repo's test-tmp/; the keyring is
// never touched and the local ADE port is an ephemeral one (never 3100).
import { chromium, expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { deadPort } from "../test/fixtures/ade-fixture.ts";
import { DESKTOP, tmpRoot } from "./helpers.ts";

const BINARY = path.join(DESKTOP, "release", "linux-unpacked", "ade-desktop");

// Playwright's _electron launcher injects --inspect, which the packaged app's fuses refuse
// (EnableNodeCliInspectArguments is off on purpose). So the real binary is started as is and
// driven over Chromium's own debugging port, which the fuses don't touch.
test.skip(process.platform !== "linux" || !existsSync(BINARY), "no packaged app: run npm run dist:linux");

test("the packaged app boots to the connect screen with no console errors", async () => {
  const root = tmpRoot();
  const home = path.join(root, "h");
  const tmp = path.join(root, "t");
  mkdirSync(home, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  const child = spawn(BINARY, ["--password-store=basic", "--ozone-platform=headless", "--remote-debugging-port=0"], {
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      XDG_CACHE_HOME: path.join(home, ".cache"),
      XDG_DATA_HOME: path.join(home, ".local", "share"),
      TMPDIR: tmp,
      TMP: tmp,
      TEMP: tmp,
      ADE_DESKTOP_USER_DATA: path.join(root, "u"),
      ADE_DESKTOP_LOCAL_PORT: String(await deadPort()),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      let seen = "";
      const timer = setTimeout(() => reject(new Error(`no DevTools endpoint from the packaged app:\n${seen}`)), 30_000);
      child.stderr.on("data", (chunk: Buffer) => {
        seen += chunk.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
        if (m?.[1]) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      child.once("exit", (code) => reject(new Error(`the packaged app exited early (${code}):\n${seen}`)));
    });
    const browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    if (!context) throw new Error("no browser context");
    const shell =
      context.pages().find((p) => p.url().startsWith("ade-shell://")) ??
      (await context.waitForEvent("page", { predicate: (p) => p.url().startsWith("ade-shell://"), timeout: 15_000 }));
    const errors: string[] = [];
    shell.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    shell.on("pageerror", (e) => errors.push(e.message));
    // Reload so the listeners see the whole boot, not only what happens after they attach.
    await shell.reload();
    await expect(shell.locator(".shell[data-platform]")).toBeVisible();
    await expect(shell.getByRole("heading", { name: "Where to?" })).toBeVisible();
    await expect(shell.getByRole("combobox", { name: "Server address or name" })).toBeVisible();
    // The update panel in an unpacked (non-AppImage) install: no AppImage, so it says updates go elsewhere.
    await shell.getByRole("button", { name: "About and updates" }).click();
    await expect(shell.locator("[data-role=updates-unavailable]")).toContainText("package manager");
    expect(errors).toEqual([]);
    await browser.close().catch(() => undefined);
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => (child.exitCode !== null ? r(null) : child.once("exit", r)));
    rmSync(root, { recursive: true, force: true });
  }
});
