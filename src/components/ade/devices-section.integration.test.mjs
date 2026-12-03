import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const executablePath = process.env.ADE_TEST_CHROMIUM || "/usr/bin/chromium";
const FINGERPRINT =
  "AA:BB:CC:DD:11:22:33:44:55:66:77:88:99:00:EE:FF:01:02:03:04:05:06:07:08:09:0A:0B:0C:0D:0E:0F:10";
const DEVICES = [
  {
    id: "d1",
    name: "Studio Mac",
    createdAt: "2026-11-20T10:00:00.000Z",
    lastSeenAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    current: true,
  },
  {
    id: "d2",
    name: "Work laptop",
    createdAt: "2026-11-01T10:00:00.000Z",
    lastSeenAt: new Date(Date.now() - 2 * 86400 * 1000).toISOString(),
    current: false,
  },
];

/** Runs in the page before the app: a fake local service behind window.fetch (the network boundary). */
function mockService({ hello, devices, devicesStatus, deleteStatus }) {
  window.__requests = [];
  window.__copied = [];
  const state = { devices: structuredClone(devices) };
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const method = (init.method ?? "GET").toUpperCase();
    window.__requests.push({ method, path: url.pathname });
    if (url.pathname === "/api/hello") return json(hello);
    if (url.pathname === "/api/devices" && method === "GET") {
      if (devicesStatus === 403) return json({ error: "Forbidden" }, 403);
      if (devicesStatus === 500) return json({ error: "Device store unreadable" }, 500);
      return json({ devices: state.devices });
    }
    const del = url.pathname.match(/^\/api\/devices\/([^/]+)$/);
    if (del && method === "DELETE") {
      if (deleteStatus) return json({ error: "Could not remove the device" }, deleteStatus);
      state.devices = state.devices.filter((device) => device.id !== del[1]);
      return new Response(null, { status: 204 });
    }
    return json({ error: `Unexpected ${method} ${url.pathname}` }, 404);
  };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text) => void window.__copied.push(text) },
  });
}

async function startFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ade-devices-ui-"));
  const source = path.resolve("src");
  await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
  await mkdir(path.join(root, "public"));
  const write = (name, text) => writeFile(path.join(root, name), text);
  await write(
    "index.html",
    '<div id="root" style="min-height:100vh;background:var(--background);color:var(--foreground)"></div><script type="module" src="/fixture.jsx"></script>',
  );
  await write(
    "fixture.jsx",
    `
    import React from "react";
    import {createRoot} from "react-dom/client";
    import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
    import {DevicesSection} from "@/components/ade/DevicesSection";
    import {NoticeDialogHost} from "@/components/ade/NoticeDialog";
    import "@/styles.css";
    const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
    createRoot(document.getElementById("root")).render(
      <QueryClientProvider client={client}><main className="workspace-page"><DevicesSection /></main><NoticeDialogHost /></QueryClientProvider>,
    );
  `,
  );
  const server = await createServer({
    configFile: false,
    root,
    publicDir: path.resolve("public"),
    cacheDir: path.join(root, ".vite-cache"),
    logLevel: "silent",
    plugins: [react(), (await import("@tailwindcss/vite")).default()],
    resolve: {
      alias: [{ find: "@", replacement: source }],
      dedupe: ["react", "react-dom"],
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      fs: { allow: [source, root, path.resolve("node_modules"), path.resolve("public")] },
    },
  });
  await server.listen();
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
  t.after(async () => {
    await browser.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  return async (options) => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    page.on("pageerror", (error) => console.error("Devices browser error:", error));
    await page.addInitScript(mockService, {
      hello: {
        ade: true,
        name: "box",
        version: "1",
        pairing: true,
        tls: true,
        fingerprint: FINGERPRINT,
      },
      devices: DEVICES,
      ...options,
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByText("Devices", { exact: true }).waitFor();
    return page;
  };
}

const skip = !existsSync(executablePath);

test(
  "Devices lists paired devices, removes one after confirming, and copies the fingerprint",
  { skip },
  async (t) => {
    const open = await startFixture(t);
    const page = await open({});
    await page.getByText("ADE password is on. ADE Desktop asks for it once per device.").waitFor();
    const studio = page.locator('[data-device="d1"]');
    await studio.getByText("Studio Mac").waitFor();
    await studio.getByText("This device").waitFor();
    await studio.getByText(/Paired Nov 20, 2026/).waitFor();
    await studio.getByText(/Last seen 3 hours ago/).waitFor();
    assert.equal(await page.locator('[data-device="d2"]').getByText("This device").count(), 0);
    await page
      .locator('[data-device="d2"]')
      .getByText(/Last seen 2 days ago/)
      .waitFor();

    assert.equal(
      await page.getByTestId("fingerprint").textContent(),
      "aabb ccdd 1122 3344 5566 7788 9900 eeff …",
    );
    await page.getByRole("button", { name: "Copy full fingerprint" }).click();
    await page.getByRole("button", { name: "Copied" }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__copied), [FINGERPRINT]);
    // Announced to screen readers, and it is a moment: the button reads "Copy" again afterwards.
    assert.equal(await page.getByTestId("copy-status").getAttribute("aria-live"), "polite");
    assert.equal(await page.getByTestId("copy-status").textContent(), "Fingerprint copied");
    await page.getByRole("button", { name: "Copy full fingerprint" }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByTestId("copy-status").textContent(), "");

    // Removing the device in use says it will be disconnected.
    await page.getByRole("button", { name: "Remove Studio Mac" }).click();
    const own = page.getByRole("alertdialog");
    await own
      .getByText(
        "This is the device you're using. It will be disconnected and need the ADE password again.",
      )
      .waitFor();
    await own.getByRole("button", { name: "Cancel" }).click();
    await own.waitFor({ state: "detached" });

    // Cancel does not delete.
    await page.getByRole("button", { name: "Remove Work laptop" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText("Remove Work laptop?").waitFor();
    await dialog.getByText("It will need the ADE password to connect again.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(
      (await page.evaluate(() => window.__requests)).some((r) => r.method === "DELETE"),
      false,
    );

    await page.getByRole("button", { name: "Remove Work laptop" }).click();
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await page.locator('[data-device="d2"]').waitFor({ state: "detached" });
    const requests = await page.evaluate(() => window.__requests);
    const del = requests.findIndex((r) => r.method === "DELETE");
    assert.equal(requests[del].path, "/api/devices/d2");
    assert.equal(
      requests.slice(del + 1).some((r) => r.path === "/api/devices"),
      true,
    );
    await page.locator('[data-device="d1"]').waitFor();
  },
);

test("Devices shows a visible error when removing fails", { skip }, async (t) => {
  const open = await startFixture(t);
  const page = await open({ deleteStatus: 500 });
  await page.getByRole("button", { name: "Remove Work laptop" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("alert").getByText("Could not remove the device").waitFor();
  await page.locator('[data-device="d2"]').waitFor();
});

test("Devices explains a 403 and shows no list", { skip }, async (t) => {
  const open = await startFixture(t);
  const page = await open({ devicesStatus: 403 });
  await page.getByText("Devices can be managed from this computer or a paired device.").waitFor();
  assert.equal(await page.locator("[data-device]").count(), 0);
});

test("Devices shows server errors and the empty state honestly", { skip }, async (t) => {
  const open = await startFixture(t);
  const failing = await open({ devicesStatus: 500 });
  await failing.getByRole("alert").getByText("Device store unreadable").waitFor();
  const empty = await open({ devices: [] });
  await empty.getByText("No paired devices.").waitFor();
});

test(
  "Devices tells the user how to turn the ADE password on and copies the command",
  { skip },
  async (t) => {
    const open = await startFixture(t);
    const page = await open({
      hello: { ade: true, name: "box", version: "1", pairing: false, tls: false },
    });
    await page.getByText(/No ADE password yet\. Run/).waitFor();
    await page.getByText("ade password", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("fingerprint").count(), 0);
    await page.getByRole("button", { name: "Copy command" }).click();
    await page.getByRole("button", { name: "Copied" }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__copied), ["ade password"]);
  },
);
