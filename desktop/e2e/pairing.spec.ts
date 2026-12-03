// ADE Desktop pairing against a REAL ADE server (scripts/start-local.mjs, bound to 127.0.0.2 so
// it answers TLS, with its own HOME under test-tmp/ and an ephemeral port; never 3100).
import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import { shortFingerprint } from "../main/pairing/fingerprint.ts";
import { connectByAddress, launch, main, serverPage, type Launched } from "./helpers.ts";
import { startMitm, type MitmProxy } from "./mitm-proxy.ts";
import { PASSWORD, removeAllDevices, startRealAde, type RealAde } from "./real-ade.ts";

const NO_KEYRING = "This computer has no keyring, so you'll be asked again next time.";
const launched: Launched[] = [];
const ades: RealAde[] = [];
let mitm: MitmProxy | null = null;

test.afterEach(async () => {
  for (const l of launched.splice(0)) await l.close().catch(() => undefined);
  await mitm?.close().catch(() => undefined);
  mitm = null;
  for (const a of ades.splice(0)) await a.stop().catch(() => undefined);
});

async function ade(options?: Parameters<typeof startRealAde>[0]) {
  const a = await startRealAde(options);
  ades.push(a);
  return a;
}
async function app(options: Parameters<typeof launch>[0] = {}) {
  const l = await launch({ ...options, env: { ADE_DESKTOP_TEST_KEYRING: "ok", ...options.env } });
  launched.push(l);
  return l;
}

const card = (l: Launched) => l.shell.locator('[data-role="pw-card"]');
const field = (l: Launched) => l.shell.locator("#pw-in");
const railItem = (l: Launched) => l.shell.locator(".o6-rail [data-rail-id]");
const connectButton = (l: Launched) => card(l).getByRole("button", { name: "Connect", exact: true });

/** Type the server's address, wait for the password step, check what it shows about the certificate. */
async function openStep(l: Launched, address: string, fingerprint: string) {
  await connectByAddress(l.shell, address);
  await expect(card(l)).toBeVisible();
  await expect(l.shell.locator('[data-role="pw-fingerprint"]')).toContainText(shortFingerprint(fingerprint));
  await expect(l.shell.locator('[data-role="pw-fingerprint"]')).toContainText("Compare with Settings → Devices on that computer.");
}

async function pair(l: Launched, password: string, { remember = true }: { remember?: boolean } = {}) {
  await field(l).fill(password);
  const box = card(l).getByRole("checkbox", { name: /Remember this device/ });
  if ((await box.isChecked()) !== remember) await box.setChecked(remember);
  await connectButton(l).click();
}

const serverId = (l: Launched) => main(l.app, (api) => api.state().servers.find((s) => s.paired)?.id ?? null);

test("pairs with the right password: ADE loads over https and host tools work; the cookie reaches fetch, SSE and wss", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  // Show / hide.
  await field(l).fill("visible?");
  await expect(field(l)).toHaveAttribute("type", "password");
  await card(l).getByRole("button", { name: "Show password" }).click();
  await expect(field(l)).toHaveAttribute("type", "text");
  await card(l).getByRole("button", { name: "Hide password" }).click();
  await expect(field(l)).toHaveAttribute("type", "password");
  // Remember is on by default.
  await expect(card(l).getByRole("checkbox", { name: /Remember this device/ })).toBeChecked();
  await pair(l, PASSWORD);

  const page = await serverPage(l.app, a.httpsOrigin);
  await page.waitForLoadState("load");
  expect(page.url().startsWith(`${a.httpsOrigin}/`)).toBe(true);
  await expect(page).toHaveTitle(/ADE/);
  await expect(card(l)).toHaveCount(0);
  expect(a.devices().map((d) => d.name)).toEqual([os.hostname()]);

  const id = (await serverId(l)) as string;
  const saved = await main(l.app, (api, sid) => api.pairingOf(sid), id);
  expect(saved).toMatchObject({ paired: true, remembered: true, fingerprint: a.fingerprint(), url: a.httpsOrigin });

  const probe = (p: Page) =>
    p.evaluate(async () => {
      const out: Record<string, unknown> = {};
      const devices = await fetch("/api/devices");
      out["devices"] = devices.status;
      out["current"] = devices.ok ? ((await devices.json()) as { devices: { current: boolean }[] }).devices.some((d) => d.current) : null;
      out["editor"] = (await fetch("/api/editor/none/entries")).status;
      out["terminal"] = (await fetch("/api/terminal/none")).status;
      out["visible"] = document.cookie;
      out["sse"] = await new Promise((resolve) => {
        const es = new EventSource("/api/events");
        const t = setTimeout(() => { es.close(); resolve("timeout"); }, 6000);
        es.onopen = () => { clearTimeout(t); es.close(); resolve("open"); };
        es.onerror = () => { clearTimeout(t); es.close(); resolve("error"); };
      });
      out["ws"] = await new Promise((resolve) => {
        const ws = new WebSocket(`wss://${location.host}/preview-stream`);
        const t = setTimeout(() => { ws.close(); resolve("timeout"); }, 6000);
        ws.onopen = () => { clearTimeout(t); ws.close(); resolve("open"); };
        ws.onerror = () => { clearTimeout(t); resolve("error"); };
      });
      return out;
    });

  // The spike: the cookie alone carries fetch, EventSource and the WebSocket upgrade.
  const withCookie = await probe(page);
  console.log("spike (cookie only):", JSON.stringify(withCookie));
  expect(withCookie).toMatchObject({ devices: 200, current: true, editor: 404, sse: "open", ws: "open", visible: "" });
  expect(withCookie["terminal"]).not.toBe(403); // host tools are allowed for a paired device
  const cookies = await main(l.app, (api, sid) => api.cookiesOf(sid), id);
  expect(cookies.find((c) => c.name === "ade_device")).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", session: true });

  // Control: without the cookie the same requests are refused, so the cookie is what carried them.
  await main(l.app, (api, args) => api.removeDeviceCookie(args.id, args.origin), { id, origin: a.httpsOrigin });
  const without = await probe(page);
  console.log("spike (cookie removed):", JSON.stringify(without));
  expect(without["devices"]).toBe(403);
  expect(without["editor"]).toBe(403);
  expect(without["ws"]).toBe("error");

  // Nothing readable on disk: no key, no pinned fingerprint, no address.
  const file = readFileSync(await main(l.app, (api) => api.credentialsFile()), "utf8");
  expect(file).not.toContain(a.fingerprint());
  expect(file).not.toContain(a.host);
});

test("a wrong password shows 'Wrong password.' and keeps the field focused; the right one then works", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, "not the password");
  const error = l.shell.locator('[data-role="pw-error"]');
  await expect(error).toHaveText("Wrong password.");
  await expect(field(l)).toHaveValue("not the password");
  await expect(field(l)).toBeFocused();
  await expect(field(l)).toHaveAttribute("aria-invalid", "true");
  expect(a.devices()).toEqual([]);
  expect(await railItem(l).count()).toBe(0); // nothing saved by a failed attempt
  await field(l).fill(PASSWORD);
  await expect(error).toHaveCount(0);
  await connectButton(l).click();
  await serverPage(l.app, a.httpsOrigin);
  expect(a.devices()).toHaveLength(1);
});

test("too many wrong tries: 'Too many tries. Try again in N minutes.'", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  for (let i = 0; i < 5; i++) {
    await pair(l, `wrong password ${i}`);
    await expect(l.shell.locator('[data-role="pw-error"]')).toHaveText("Wrong password.");
  }
  await pair(l, "wrong password again");
  await expect(l.shell.locator('[data-role="pw-error"]')).toHaveText("Too many tries. Try again in 1 minute.");
  await expect(field(l)).toBeFocused();
  expect(a.devices()).toEqual([]);
});

test("pairing turned off between hello and login says to run ade password first", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  const { rmSync } = await import("node:fs");
  rmSync(`${a.dataDir}/pairing.json`);
  await pair(l, PASSWORD);
  await expect(l.shell.locator('[data-role="pw-error"]')).toHaveText("Pairing is off on that computer. Run ade password on it first.");
  await expect(l.shell.locator('[data-role="pw-error"] code')).toHaveText("ade password");
});

test("a server that was paired and now has no password says to run ade password, instead of asking for a token", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  const id = (await serverId(l)) as string;
  await l.shell.evaluate((sid) => window.adeDesktop.forget(sid), id);
  const { rmSync } = await import("node:fs");
  rmSync(`${a.dataDir}/pairing.json`);
  await l.shell.evaluate(() => window.adeDesktop.home());
  await connectByAddress(l.shell, a.origin);
  const error = l.shell.locator('[data-role="addr-error"]');
  await expect(error).toHaveText("Pairing is off on that computer. Run ade password on it first.");
  await expect(error.locator("code")).toHaveText("ade password");
  await expect(card(l)).toHaveCount(0);
});

test("typing the https address of a self-signed ADE reaches the password step too", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.httpsOrigin, a.fingerprint());
  await pair(l, PASSWORD);
  const page = await serverPage(l.app, a.httpsOrigin);
  await page.waitForLoadState("load");
  expect(a.devices()).toHaveLength(1);
});

test("an older server with no pairing keeps the token sign-in, unchanged", async () => {
  const a = await ade({ password: null });
  const l = await app();
  await connectByAddress(l.shell, `${a.origin}/?token=${a.token}`);
  await expect(card(l)).toHaveCount(0);
  const page = await serverPage(l.app, a.origin);
  await expect(page).toHaveTitle(/ADE/);
  expect(a.devices()).toEqual([]);
});

test("remember on survives an app restart; remember off does not", async () => {
  const a = await ade();
  let l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  const id = (await serverId(l)) as string;
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: true, remembered: true });
  const root = l.root;
  await l.quit();

  l = await app({ root });
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: true, remembered: true, fingerprint: a.fingerprint() });
  await l.shell.evaluate((sid) => window.adeDesktop.open(sid), id);
  const page = await serverPage(l.app, a.httpsOrigin);
  await page.waitForLoadState("load");
  expect(await page.evaluate(async () => (await fetch("/api/devices")).status)).toBe(200);
  await expect(card(l)).toHaveCount(0);
  expect(a.devices()).toHaveLength(1); // the same device: no second pairing

  // Remember off: a fresh app, the device is paired for this run only.
  const b = await ade();
  const m = await app();
  await openStep(m, b.origin, b.fingerprint());
  await pair(m, PASSWORD, { remember: false });
  await serverPage(m.app, b.httpsOrigin);
  const mid = (await serverId(m)) as string;
  expect(await main(m.app, (api, sid) => api.pairingOf(sid), mid)).toMatchObject({ paired: true, remembered: false });
  expect(existsSync(await main(m.app, (api) => api.credentialsFile()))).toBe(false);
  const mroot = m.root;
  await m.quit();
  const n = await app({ root: mroot });
  expect(await main(n.app, (api, sid) => api.pairingOf(sid), mid)).toMatchObject({ paired: false });
  await n.shell.evaluate((sid) => window.adeDesktop.open(sid), mid);
  await expect(card(n)).toBeVisible(); // it asks again
  await expect(n.shell.locator('[data-role="pw-fingerprint"]')).toContainText(shortFingerprint(b.fingerprint()));
});

test("no keyring (basic_text): remember on still keeps the key in memory only, and says so", async () => {
  const a = await ade();
  let l = await app({ env: { ADE_DESKTOP_TEST_KEYRING: "none" } });
  await expect(l.shell.locator('[data-role="keyring-warning"]')).toHaveText(NO_KEYRING);
  await openStep(l, a.origin, a.fingerprint());
  await expect(card(l).locator('[data-role="keyring-warning"]')).toHaveText(NO_KEYRING);
  await card(l).getByRole("checkbox", { name: /Remember this device/ }).setChecked(false);
  await expect(card(l).locator('[data-role="keyring-warning"]')).toHaveCount(0); // only when remembering matters
  await card(l).getByRole("checkbox", { name: /Remember this device/ }).setChecked(true);
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  const id = (await serverId(l)) as string;
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: true, remembered: false });
  expect(existsSync(await main(l.app, (api) => api.credentialsFile()))).toBe(false);
  const root = l.root;
  await l.quit();
  l = await app({ root, env: { ADE_DESKTOP_TEST_KEYRING: "none" } });
  await l.shell.evaluate((sid) => window.adeDesktop.open(sid), id);
  await expect(card(l)).toBeVisible();
});

test("removing the device on the server makes the app ask again, mid-session and after a restart", async () => {
  const a = await ade();
  let l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  const page = await serverPage(l.app, a.httpsOrigin);
  await page.waitForLoadState("load");
  const id = (await serverId(l)) as string;
  removeAllDevices(a);
  // The page's next API call is refused; the app checks with the key and finds it gone.
  await page.evaluate(() => fetch("/api/bootstrap").then((r) => r.status)).catch(() => undefined);
  await expect(card(l)).toBeVisible({ timeout: 15_000 });
  await expect(card(l).getByRole("heading")).toContainText("removed this device");
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: false });
  const left = JSON.parse(readFileSync(await main(l.app, (api) => api.credentialsFile()), "utf8")) as { entries: Record<string, string> };
  expect(left.entries[id]).toBeUndefined();
  // Pair again from that step.
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  await expect(card(l)).toHaveCount(0);
  expect(a.devices()).toHaveLength(1);

  // After a restart: the saved key is found out at open time, before any page loads.
  removeAllDevices(a);
  const root = l.root;
  await l.quit();
  l = await app({ root });
  await l.shell.evaluate((sid) => window.adeDesktop.open(sid), id);
  await expect(card(l)).toBeVisible({ timeout: 15_000 });
  await expect(card(l).getByRole("heading")).toContainText("removed this device");
  expect((await main(l.app, (api) => api.views())).length).toBe(0); // no page was ever loaded
});

test("Forget this device asks the server to remove it, then deletes the key and the pin", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  const id = (await serverId(l)) as string;
  expect(a.devices()).toHaveLength(1);
  await railItem(l).click({ button: "right" });
  await l.shell.getByRole("menuitem", { name: "Forget this device" }).click();
  const dialog = l.shell.locator('[data-role="confirm"]');
  await expect(dialog).toContainText("asks");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(a.devices()).toHaveLength(1); // nothing happened without the confirmation
  await railItem(l).click({ button: "right" });
  await l.shell.getByRole("menuitem", { name: "Forget this device" }).click();
  await dialog.getByRole("button", { name: "Forget", exact: true }).click();
  await expect(l.shell.locator(".tb-toast, .toast")).toContainText("It was also removed from the server.");
  expect(a.devices()).toEqual([]);
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: false, fingerprint: null });
  expect(await main(l.app, (api, sid) => api.cookiesOf(sid), id)).toEqual([]);
  // The server is still saved: opening it asks for the password.
  await l.shell.evaluate((sid) => window.adeDesktop.open(sid), id);
  await expect(card(l)).toBeVisible();
});

test("Forget this device with the server unreachable still forgets here, and says it couldn't remove it there", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  const id = (await serverId(l)) as string;
  await a.stop();
  ades.splice(ades.indexOf(a), 1);
  await l.shell.evaluate((sid) => window.adeDesktop.forget(sid), id).then((r) => expect(r).toEqual({ paired: true, server: "unreachable" }));
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: false });
});

test("a man in the middle with its own certificate: pairing fails, nothing is created or saved", async () => {
  const a = await ade();
  mitm = await startMitm(a.port);
  const l = await app();
  await connectByAddress(l.shell, mitm.origin);
  await expect(card(l)).toBeVisible();
  // The step shows the certificate the app actually saw: the proxy's, not the server's.
  await expect(l.shell.locator('[data-role="pw-fingerprint"]')).toContainText(shortFingerprint(mitm.fingerprint));
  expect(shortFingerprint(mitm.fingerprint)).not.toBe(shortFingerprint(a.fingerprint()));
  await pair(l, PASSWORD);
  await expect(l.shell.locator('[data-role="pw-error"]')).toContainText("This isn't the server it says it is");
  expect(a.devices()).toEqual([]); // no device was created on the real server
  expect(mitm.seen()).toContain("/api/pair/start");
  expect(mitm.seen()).not.toContain("/api/pair/finish"); // the proof failed on the client, so no finish was ever sent
  expect(await railItem(l).count()).toBe(0);
  expect(await main(l.app, (api) => api.state().servers.filter((s) => !s.isLocal).length)).toBe(0);
  expect(existsSync(await main(l.app, (api) => api.credentialsFile()))).toBe(false);
});

test("a pinned partition refuses another certificate for the same host and accepts the pinned one", async () => {
  const a = await ade();
  mitm = await startMitm(a.port);
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  await serverPage(l.app, a.httpsOrigin);
  const id = (await serverId(l)) as string;
  const good = await main(l.app, (api, args) => api.partitionFetch(args.id, `${args.origin}/api/hello`), { id, origin: a.httpsOrigin });
  expect(good).toMatchObject({ ok: true, status: 200 });
  const bad = await main(l.app, (api, args) => api.partitionFetch(args.id, `${args.origin}/api/hello`), { id, origin: `https://127.0.0.2:${(mitm as MitmProxy).port}` });
  expect(bad.ok).toBe(false);
  expect(mitm.seen()).not.toContain("ade_device"); // the key never reached the impostor
});

test("a pinned server whose certificate changes: 'This isn't the server you paired with', never auto-accepted; forget and pair again recovers", async () => {
  const a = await ade();
  const l = await app();
  await openStep(l, a.origin, a.fingerprint());
  await pair(l, PASSWORD);
  const page = await serverPage(l.app, a.httpsOrigin);
  await page.waitForLoadState("load");
  const id = (await serverId(l)) as string;
  const oldFingerprint = a.fingerprint();

  await a.restart({ newCertificate: true });
  expect(a.fingerprint()).not.toBe(oldFingerprint);
  // The page loses its connection; the next open re-checks the certificate against the pin.
  await l.shell.evaluate((sid) => window.adeDesktop.disconnect(sid), id);
  await l.shell.evaluate((sid) => window.adeDesktop.open(sid), id);
  const changed = l.shell.locator('[data-role="cert-changed"]');
  await expect(changed).toBeVisible({ timeout: 15_000 });
  await expect(changed).toContainText("This isn't the server you paired with");
  await expect(changed).toContainText("Its certificate changed.");
  expect(await main(l.app, (api) => api.views().length)).toBe(0); // nothing loaded, no key sent
  await expect(railItem(l)).toHaveAttribute("aria-label", /Certificate changed\. This isn't the server you paired with\./);
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: true, fingerprint: oldFingerprint }); // the pin is untouched

  // Opening it again still doesn't accept the new certificate.
  await l.shell.evaluate((sid) => window.adeDesktop.open(sid), id);
  await expect(changed).toBeVisible();
  expect(await main(l.app, (api) => api.views().length)).toBe(0);

  // Cancel leaves the state on the rail and in Recent.
  await changed.getByRole("button", { name: "Cancel" }).click();
  await expect(l.shell.getByRole("heading", { name: /Add a server|Where to\?/ })).toBeVisible();
  await expect(l.shell.locator(`[data-srv="${id}"]`)).toContainText("Certificate changed");
  await expect(railItem(l)).toHaveAttribute("aria-label", /Certificate changed/);

  // Forget and pair again (confirmed in the page) opens the password step for the new certificate.
  await railItem(l).click();
  await changed.getByRole("button", { name: "Forget and pair again" }).click();
  const dialog = l.shell.locator('[data-role="confirm"]');
  await expect(dialog).toContainText("can't ask it to remove this device");
  await dialog.getByRole("button", { name: "Forget and pair again" }).click();
  await expect(card(l)).toBeVisible();
  await expect(l.shell.locator('[data-role="pw-fingerprint"]')).toContainText(shortFingerprint(a.fingerprint()));
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: false, fingerprint: null });
  // The server's password was registered for the old certificate: it says to run `ade password`.
  await pair(l, PASSWORD);
  await expect(l.shell.locator('[data-role="pw-error"]')).toContainText("Run ade password on it first.");
  await a.setPassword();
  await connectButton(l).click();
  const again = await serverPage(l.app, a.httpsOrigin);
  await again.waitForLoadState("load");
  expect(await again.evaluate(async () => (await fetch("/api/devices")).status)).toBe(200);
  expect(await main(l.app, (api, sid) => api.pairingOf(sid), id)).toMatchObject({ paired: true, fingerprint: a.fingerprint() });
});
