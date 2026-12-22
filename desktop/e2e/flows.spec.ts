import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { deadPort, startFixture, type Fixture } from "../test/fixtures/fsf-fixture.ts";
import { writeFakeBin } from "../test/fixtures/fake-fsf.ts";
import { connectByAddress, launch, main, serverPage, type Launched } from "./helpers.ts";

const fixtures: Fixture[] = [];
let l: Launched | null = null;
test.afterEach(async () => {
  await l?.close();
  l = null;
  await Promise.all(fixtures.splice(0).map((f) => f.close()));
});
async function fixture(opts: Parameters<typeof startFixture>[0] = {}) {
  const f = await startFixture(opts);
  fixtures.push(f);
  return f;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const railItem = (shell: Page, name: string) =>
  shell.locator(".o6-rail").getByRole("button", { name: new RegExp(`^${esc(name)}: `) });
const views = (launched: Launched) => main(launched.app, (api) => api.views());
const nameOf = (f: Fixture, first: boolean) => (first ? "127.0.0.1" : `127.0.0.1:${f.port}`);

test("connects by typed address and shows that server's own FSF", async () => {
  const a = await fixture({ name: "alpha" });
  l = await launch();
  await expect(l.shell.getByRole("heading", { name: "Where to?" })).toBeVisible();
  await connectByAddress(l.shell, a.origin);
  const page = await serverPage(l.app, a.origin);
  await expect(page.locator("#name")).toHaveText("alpha");
  await expect(railItem(l.shell, "127.0.0.1")).toHaveAttribute("aria-label", "127.0.0.1: Connected");
  await expect(l.shell.locator(".tb-title")).toHaveText("127.0.0.1 · FSF Desktop");
  await expect.poll(async () => (await views(l as Launched)).map((v) => v.visible)).toEqual([true]);
  // Its view fills the area right of the rail and below the title bar.
  const stage = await l.shell.locator(".stage").boundingBox();
  const [view] = await views(l);
  expect(view?.bounds.width).toBe(Math.round(stage?.width ?? 0));
  expect(view?.bounds.height).toBe(Math.round(stage?.height ?? 0));
});

test("+ adds a server; switching shows and hides views and keeps each server's state", async () => {
  const a = await fixture({ name: "alpha" });
  const b = await fixture({ name: "bravo" });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  const pa = await serverPage(l.app, a.origin);
  await pa.locator("#draft").fill("kept in alpha");

  await l.shell.getByRole("button", { name: "Add a server" }).click();
  const input = l.shell.getByRole("combobox", { name: "Server address or name" });
  await expect(input).toBeFocused();
  await expect(l.shell.getByRole("listbox", { name: "Servers" })).toBeVisible();
  await expect(l.shell.getByRole("heading", { name: "Add a server" })).toBeVisible();
  await connectByAddress(l.shell, b.origin);
  const pb = await serverPage(l.app, b.origin);
  await expect(pb.locator("#name")).toHaveText("bravo");
  await expect(railItem(l.shell, nameOf(b, false))).toHaveAttribute("aria-current", "page");

  await railItem(l.shell, nameOf(a, true)).click();
  await expect(railItem(l.shell, nameOf(a, true))).toHaveAttribute("aria-current", "page");
  await expect
    .poll(async () => Object.fromEntries((await views(l as Launched)).map((v) => [v.url.startsWith(a.origin) ? "a" : "b", v.visible])))
    .toEqual({ a: true, b: false });
  await expect(pa.locator("#draft")).toHaveValue("kept in alpha");

  // Home hides every view; the Recent tiles list both servers.
  await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
  await expect.poll(async () => (await views(l as Launched)).every((v) => !v.visible)).toBe(true);
  await expect(l.shell.locator(".ab-tile")).toHaveCount(2);
});

test("disconnect dims the server; selecting it reconnects", async () => {
  const a = await fixture({ name: "alpha" });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  await serverPage(l.app, a.origin);
  await railItem(l.shell, "127.0.0.1").click({ button: "right" });
  const menu = l.shell.getByRole("menu", { name: "127.0.0.1 menu" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await menu.getByRole("menuitem", { name: "Disconnect" }).click();
  await expect(railItem(l.shell, "127.0.0.1")).toHaveAttribute("aria-label", "127.0.0.1: Disconnected. Select to reconnect.");
  await expect(l.shell.locator(".mg.is-off")).toHaveCount(1);
  await expect(l.shell.getByRole("status").filter({ hasText: "Disconnected from 127.0.0.1" })).toBeVisible();
  await expect.poll(async () => (await views(l as Launched)).length).toBe(0);

  await railItem(l.shell, "127.0.0.1").click();
  await expect(railItem(l.shell, "127.0.0.1")).toHaveAttribute("aria-label", "127.0.0.1: Connected");
  await expect.poll(async () => (await views(l as Launched)).map((v) => v.visible)).toEqual([true]);
});

test("remove from rail asks first; the title-bar menu and keyboard reach it too", async () => {
  const a = await fixture({ name: "alpha" });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  await serverPage(l.app, a.origin);

  // Keyboard: focus the server on the rail, open its menu with the Menu key, Esc closes it.
  await railItem(l.shell, "127.0.0.1").focus();
  await l.shell.keyboard.press("ContextMenu");
  await expect(l.shell.getByRole("menu")).toBeVisible();
  await l.shell.keyboard.press("Escape");
  await expect(l.shell.getByRole("menu")).toHaveCount(0);
  await expect(railItem(l.shell, "127.0.0.1")).toBeFocused();
  await l.shell.keyboard.press("ArrowUp");
  await expect(l.shell.getByRole("button", { name: "Home: connect screen" })).toBeFocused();

  await l.shell.getByRole("button", { name: "127.0.0.1 menu" }).click();
  await l.shell.getByRole("menuitem", { name: "Remove from rail" }).click();
  const dialog = l.shell.getByRole("alertdialog", { name: "Remove 127.0.0.1 from the rail?" });
  await expect(dialog).toBeVisible();
  // While the dialog is open the server view is swapped for a still image under the scrim.
  await expect.poll(async () => (await views(l as Launched)).map((v) => v.visible)).toEqual([false]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(railItem(l.shell, "127.0.0.1")).toBeVisible();
  await expect.poll(async () => (await views(l as Launched)).map((v) => v.visible)).toEqual([true]);

  await railItem(l.shell, "127.0.0.1").click({ button: "right" });
  await l.shell.getByRole("menuitem", { name: "Remove from rail" }).click();
  await l.shell.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(railItem(l.shell, "127.0.0.1")).toHaveCount(0);
  await expect(l.shell.getByRole("heading", { name: "Where to?" })).toBeVisible();
  // Still saved: it is a Recent tile, and its … menu removes it from saved (with a confirm).
  await expect(l.shell.locator(".ab-tile")).toHaveCount(1);
  await l.shell.getByRole("button", { name: "Manage 127.0.0.1" }).click();
  await l.shell.getByRole("menuitem", { name: "Remove from saved" }).click();
  await l.shell.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(l.shell.locator(".ab-tile")).toHaveCount(0);
  expect(JSON.parse(readFileSync(await main(l.app, (api) => api.serversFile()), "utf8")).servers).toEqual([]);
});

test("at most 4 server views stay live; the least recently used reloads when reopened", async () => {
  const fx = await Promise.all(["s1", "s2", "s3", "s4", "s5"].map((name) => fixture({ name })));
  l = await launch();
  await connectByAddress(l.shell, fx[0]!.origin);
  const first = await serverPage(l.app, fx[0]!.origin);
  await first.locator("#draft").fill("unsaved");
  for (const f of fx.slice(1)) {
    await l.shell.getByRole("button", { name: "Add a server" }).click();
    await connectByAddress(l.shell, f.origin);
    await serverPage(l.app, f.origin);
  }
  await expect.poll(async () => (await views(l as Launched)).length).toBe(4);
  const live = await views(l);
  expect(live.some((v) => v.url.startsWith(fx[0]!.origin))).toBe(false);
  // Unloaded, but still connected: not dimmed on the rail.
  await expect(railItem(l.shell, "127.0.0.1")).toHaveAttribute("aria-label", "127.0.0.1: Connected");

  await railItem(l.shell, "127.0.0.1").click();
  const reloaded = await serverPage(l.app, fx[0]!.origin);
  await expect(reloaded.locator("#name")).toHaveText("s1");
  await expect(reloaded.locator("#draft")).toHaveValue("");
  await expect.poll(async () => (await views(l as Launched)).length).toBe(4);
  expect((await views(l)).some((v) => v.url.startsWith(fx[1]!.origin))).toBe(false);
});

test("external links and window.open go to the OS browser, never an in-app window", async () => {
  const other = await fixture({ name: "other" });
  const a = await fixture({ name: "alpha", otherOrigin: other.origin });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  const page = await serverPage(l.app, a.origin);
  await expect(page.locator("#name")).toHaveText("alpha");
  const windowsBefore = l.app.windows().length;
  // DOM clicks: Playwright's click would wait for the navigation the app cancels.
  for (const id of ["ext", "open-win", "off"]) await page.evaluate((x) => document.getElementById(x)?.click(), id);
  await expect
    .poll(() => main(l!.app, (api) => api.externalOpened()))
    .toEqual(["https://example.com/docs", "https://example.com/popup", `${other.origin}/`]);
  expect(l.app.windows().length).toBe(windowsBefore);
  expect(page.url()).toBe(`${a.origin}/`);
  expect(other.hits).toEqual([]);
});

test("navigation off the server's origin is blocked; its own pages still load", async () => {
  const other = await fixture({ name: "other" });
  const a = await fixture({ name: "alpha", otherOrigin: other.origin });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  const page = await serverPage(l.app, a.origin);
  await page.evaluate(() => document.getElementById("nav-off")?.click());
  await page.evaluate(() => {
    location.href = "file:///etc/passwd";
  });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(`${a.origin}/`);
  expect(other.hits).toEqual([]);
  expect(await main(l.app, (api) => api.externalOpened())).toEqual([`${other.origin}/`]);
  await page.evaluate(() => document.getElementById("same")?.click());
  await expect(page.locator("#name")).toHaveText("alpha page 2");
});

test("every web contents is sandboxed and isolated; server views get only the speech preload and no other permissions besides the microphone", async () => {
  const a = await fixture({ name: "alpha" });
  l = await launch({ args: ["--use-fake-device-for-media-stream"] });
  await connectByAddress(l.shell, a.origin);
  const page = await serverPage(l.app, a.origin);
  await expect(page.locator("#name")).toHaveText("alpha");
  const prefs = await l.app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().map((wc) => {
      // Electron's internal getter (not in its typings): the preferences each page really got.
      type Prefs = { contextIsolation?: boolean; sandbox?: boolean; nodeIntegration?: boolean; webviewTag?: boolean; preload?: string };
      const p = (wc as unknown as { getLastWebPreferences(): Prefs | null }).getLastWebPreferences() ?? {};
      return {
        url: wc.getURL(),
        contextIsolation: p.contextIsolation,
        sandbox: p.sandbox,
        nodeIntegration: p.nodeIntegration,
        webviewTag: p.webviewTag,
        preload: Boolean(p.preload),
      };
    }),
  );
  expect(prefs.length).toBeGreaterThanOrEqual(2);
  for (const p of prefs) expect(p).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false });
  // The only preload on a server view is the speech one: below, the page sees exactly { speech }.
  expect(prefs.some((p) => p.url.startsWith("fsf-shell://"))).toBe(true);
  expect(await l.shell.evaluate(() => typeof (window as unknown as { fsfDesktop?: unknown }).fsfDesktop)).toBe("object");
  expect(
    await page.evaluate(async () => ({
      node: typeof (globalThis as { require?: unknown }).require,
      bridge: Object.keys((globalThis as { fsfDesktop?: object }).fsfDesktop ?? {}),
      notifications: await Notification.requestPermission(),
      mic: await navigator.mediaDevices.getUserMedia({ audio: true }).then(
        () => "granted",
        (e: Error) => e.name,
      ),
    })),
  ).toEqual({ node: "undefined", bridge: ["speech"], notifications: "denied", mic: "granted" });
  // The shell runs under a strict CSP.
  const csp = await l.shell.evaluate(async () => {
    const s = document.createElement("script");
    s.textContent = "window.__inlineRan = true";
    document.head.append(s);
    return (window as unknown as { __inlineRan?: boolean }).__inlineRan ?? false;
  });
  expect(csp).toBe(false);
});

test("a server that needs its token shows FSF's unlock screen; a pasted sign-in link signs in", async () => {
  const a = await fixture({ name: "locked", auth: true, token: "good-token" });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  const page = await serverPage(l.app, a.origin);
  await expect(page.locator("#unlock-title")).toHaveText("Unlock FSF");

  await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
  await connectByAddress(l.shell, `${a.origin}/?token=good-token`);
  await expect(page.locator("#signed-in")).toBeVisible();
  expect(page.url()).toBe(`${a.origin}/`);
  await expect(l.shell.locator(".o6-rail [data-rail-id]")).toHaveCount(1);
  expect(readFileSync(await main(l.app, (api) => api.serversFile()), "utf8")).not.toContain("good-token");

  // Forget this device clears the sign-in: the unlock screen is back.
  await l.shell.getByRole("button", { name: "127.0.0.1 menu" }).click();
  await l.shell.getByRole("menuitem", { name: "Forget this device" }).click();
  await l.shell.getByRole("alertdialog").getByRole("button", { name: "Forget" }).click();
  await expect(page.locator("#unlock-title")).toBeVisible();
});

test("typed-address failures say what went wrong", async () => {
  const notFsf = await fixture({ title: "Vite + React" });
  const dead = await deadPort();
  l = await launch();
  const input = l.shell.getByRole("combobox", { name: "Server address or name" });
  const error = l.shell.locator('[data-role="addr-error"]');
  await input.press("Enter");
  await expect(error).toHaveText("Type an address, like 192.168.1.40 or studio-mac:3100.");
  await connectByAddress(l.shell, `127.0.0.1:${dead}`);
  await expect(error).toHaveText(`Couldn't reach 127.0.0.1:${dead}. Check FSF is running there with fsf --remote.`);
  await expect(error.locator("code")).toHaveText("fsf --remote");
  await connectByAddress(l.shell, notFsf.origin);
  await expect(error).toHaveText(`127.0.0.1:${notFsf.port} answered, but it isn't FSF (its page is “Vite + React”).`);
  await connectByAddress(l.shell, "ftp://box");
  await expect(error).toHaveText("FSF Desktop opens http and https addresses, not ftp://.");
  // The local port with nothing running points at Start FSF.
  await connectByAddress(l.shell, `localhost:${l.localPort}`);
  await expect(error).toHaveText(`Nothing is running on localhost:${l.localPort}. Start FSF on this computer first.`);
  await expect(l.shell.locator(".o6-rail [data-rail-id]")).toHaveCount(0);
  await expect(l.shell.locator('[data-role="keyring-warning"]')).toBeVisible(); // --password-store=basic
});

test("suggestions: arrows, Enter and Esc", async () => {
  const a = await fixture({ name: "alpha" });
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  await serverPage(l.app, a.origin);
  await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
  await railItem(l.shell, "127.0.0.1").click({ button: "right" });
  await l.shell.getByRole("menuitem", { name: "Disconnect" }).click();
  await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
  const input = l.shell.getByRole("combobox", { name: "Server address or name" });
  await input.click();
  const list = l.shell.getByRole("listbox", { name: "Servers" });
  await expect(list.getByRole("group", { name: "This computer" })).toBeVisible();
  await expect(list.getByRole("group", { name: "Saved" })).toBeVisible();
  // No discovery yet: the network and Tailscale groups are absent, not faked.
  await expect(list.getByText("On your network")).toHaveCount(0);
  await expect(list.getByText("On Tailscale")).toHaveCount(0);
  await input.press("Escape");
  await expect(list).toHaveCount(0);
  // Filter on the fixture's host, not a bare port prefix: the random local port can share
  // those digits and would add "This computer" ahead of the saved server.
  await input.fill(`127.0.0.1:${String(a.port).slice(0, 3)}`);
  await expect(list.getByRole("option")).toHaveCount(2);
  await expect(list.getByRole("option").first()).toContainText("Connect to");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await expect(list.getByRole("option", { selected: true })).toContainText("127.0.0.1");
  await input.press("Enter");
  await expect(railItem(l.shell, "127.0.0.1")).toHaveAttribute("aria-label", "127.0.0.1: Connected");
});

test("Start FSF runs `fsf` from PATH, connects, and stops only what it started", async () => {
  const fake = await launchBinRoot(["fsf"]);
  l = await launch({ pathFirst: [fake], isolatedPath: true });
  const row = l.shell.locator('[data-srv="local"]');
  await expect(row).toContainText("Not running");
  await row.getByRole("button", { name: "Start FSF" }).click();
  await expect(row).toContainText("Running");
  await expect(row).toContainText("It keeps running when you quit FSF Desktop");
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await row.getByRole("button", { name: "Connect" }).click();
  const page = await serverPage(l.app, `http://127.0.0.1:${l.localPort}`);
  await expect(page.locator("#name")).toHaveText("This computer (fake fsf)");
  await expect(railItem(l.shell, "This computer")).toHaveAttribute("aria-current", "page");

  await railItem(l.shell, "This computer").click({ button: "right" });
  const menu = l.shell.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Forget this device" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Disconnect" }).click();
  await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(row).toContainText("Not running");
});

test("Start FSF opens Output on the card, shows what FSF printed, and it can be closed", async () => {
  const fake = await launchBinRoot(["fsf"]);
  l = await launch({ pathFirst: [fake], isolatedPath: true, env: { FAKE_FSF_LATER: "e2e: a line printed after ready" } });
  const row = l.shell.locator('[data-srv="local"]');
  await expect(row.getByRole("button", { name: "Output" })).toHaveCount(0);
  await row.getByRole("button", { name: "Start FSF" }).click();
  const out = row.getByRole("region", { name: "Output from FSF" });
  await expect(out).toContainText(`fsf --port ${l.localPort}`, { timeout: 20_000 });
  await expect(row).toContainText("Running");
  await expect(out).toContainText("e2e: a line printed after ready", { timeout: 10_000 });
  const button = row.getByRole("button", { name: "Output" });
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(out).toHaveCount(0);
  await button.click();
  await expect(out).toContainText("e2e: a line printed after ready");
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(row).toContainText("Not running");
});

test("no `fsf` on PATH: npx runs only after an in-app confirm", async () => {
  const fake = await launchBinRoot(["npx"]);
  l = await launch({ pathFirst: [fake], isolatedPath: true });
  const row = l.shell.locator('[data-srv="local"]');
  await row.getByRole("button", { name: "Start FSF" }).click();
  await expect(row).toContainText("Not installed");
  await expect(row.locator('[data-role="local-error"]')).toHaveText("fsf isn't installed on this computer (not found on PATH).");
  await row.getByRole("button", { name: "Run with npx…" }).click();
  const dialog = l.shell.getByRole("alertdialog", { name: "Run FSF with npx?" });
  await expect(dialog).toContainText(`npx -y @dezignerdrugz/first-steps-forward@latest --port ${l.localPort}`);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(row).toContainText("Not installed");
  await row.getByRole("button", { name: "Run with npx…" }).click();
  await l.shell.getByRole("alertdialog").getByRole("button", { name: "Run with npx" }).click();
  await expect(row).toContainText("Running");
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(row).toContainText("Not running");
  await row.getByRole("button", { name: "Start FSF" }).click();
  await expect(row.locator('[data-role="local-error"]')).toHaveText(
    "fsf isn't installed on this computer (not found on PATH). FSF Desktop ran it with npx last time.",
  );
  await expect(row.locator('[data-role="local-output"]')).toHaveAttribute("aria-expanded", "true");
  await expect(row.locator('[data-role="local-output-view"] > div').first()).toHaveText(
    `$ npx -y @dezignerdrugz/first-steps-forward@latest --port ${l.localPort}`,
  );
});

test("a failing `fsf` shows its exit code and output", async () => {
  const fake = await launchBinRoot(["fsf"]);
  l = await launch({ pathFirst: [fake], isolatedPath: true, env: { FAKE_FSF_FAIL: "1" } });
  const row = l.shell.locator('[data-srv="local"]');
  await row.getByRole("button", { name: "Start FSF" }).click();
  await expect(row.locator('[data-role="local-error"]')).toHaveText("FSF exited with code 3 before it was ready.");
  await expect(row.locator(".deck-output")).toContainText("boom: the fake FSF could not start");
  await expect(row).toContainText("Didn't start");
});

test("FSF already answering on the local port: connect, don't start a second one", async () => {
  const running = await fixture({ name: "already running" });
  const fake = await launchBinRoot(["fsf"]);
  l = await launch({ pathFirst: [fake], isolatedPath: true, localPort: running.port });
  const row = l.shell.locator('[data-srv="local"]');
  await expect(row).toContainText("Already running");
  // Any FSF on this computer can be stopped from here (local-stop.spec.ts stops one).
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await row.getByRole("button", { name: "Connect" }).click();
  const page = await serverPage(l.app, running.origin);
  await expect(page.locator("#name")).toHaveText("already running");
});

test("an unreachable saved server shows Retry; Retry reloads it once it is back", async () => {
  const a = await fixture({ name: "alpha" });
  const port = a.port;
  l = await launch();
  await connectByAddress(l.shell, a.origin);
  await serverPage(l.app, a.origin);
  await railItem(l.shell, "127.0.0.1").click({ button: "right" });
  await l.shell.getByRole("menuitem", { name: "Disconnect" }).click();
  await a.close();
  fixtures.splice(fixtures.indexOf(a), 1);
  await railItem(l.shell, "127.0.0.1").click();
  const card = l.shell.locator('[data-role="offline"]');
  await expect(card).toContainText("Can't reach 127.0.0.1");
  await expect(railItem(l.shell, "127.0.0.1")).toHaveAttribute("aria-label", "127.0.0.1: Offline");
  await fixture({ name: "alpha again", port });
  await card.getByRole("button", { name: "Retry now" }).click();
  const page = await serverPage(l.app, `http://127.0.0.1:${port}`);
  await expect(page.locator("#name")).toHaveText("alpha again");
  await expect(card).toHaveCount(0);
});

async function launchBinRoot(names: string[]): Promise<string> {
  const { tmpRoot } = await import("./helpers.ts");
  return writeFakeBin(path.join(tmpRoot(), "bin"), names);
}
