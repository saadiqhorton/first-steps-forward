// Phase 2 discovery, end to end: fixture ADEs on ephemeral ports, a fake `tailscale` first
// on PATH that prints real-shaped status JSON pointing at them, and the env-gated fake mDNS
// browser (multicast in CI is unreliable). Nothing here uses port 3100 or the real network.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startFixture, type Fixture } from "../test/fixtures/ade-fixture.ts";
import { statusJson, type Peer } from "../test/fixtures/tailscale-status.ts";
import { binDir, connectByAddress, launch, main, serverPage, tmpRoot, writeFakeTailscale, type Launched } from "./helpers.ts";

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

const group = (shell: Page, name: string) => shell.getByRole("group", { name });
const peer = (host: string, ip: string, online = true): Peer => ({ host, dns: `${host}.tail1234.ts.net.`, ips: [ip], online });
const lanService = (key: string, name: string, f: Fixture) => ({ key, name, host: `${name}.local`, port: f.port, addresses: ["127.0.0.1"] });

/** A fake tailscale whose peers all answer on `port` (one fixture), plus a call log. */
function fakeTailscale(status: unknown) {
  const root = tmpRoot();
  const bin = binDir(root);
  const calls = path.join(root, "ts-calls.log");
  writeFileSync(calls, "");
  writeFakeTailscale(bin, status, calls);
  return { bin, calls: () => readFileSync(calls, "utf8").split("\n").filter(Boolean) };
}

async function openSuggestions(shell: Page) {
  await shell.getByRole("combobox", { name: "Server address or name" }).click();
  await expect(shell.getByRole("listbox", { name: "Servers" })).toBeVisible();
}

test("On your network and On Tailscale list confirmed servers; saved wins and a server shows once", async () => {
  const tail = await fixture({ name: "tail", hello: { name: "Tail Box", version: "1.2.3" } });
  const lanBox = await fixture({ name: "lan", hello: { name: "Lan Box", version: "0.9.0" } });
  const dupe = await fixture({ name: "dupe", hello: { name: "Tail Box", version: "1.2.3" } }); // same server, LAN address
  const ts = fakeTailscale(
    statusJson({ peers: [peer("tail-box", "127.0.0.1"), peer("blocked", "127.0.0.2"), peer("old", "127.0.0.1", false)] }),
  );
  l = await launch({ pathFirst: [ts.bin], isolatedPath: true, tailscale: true, env: { ADE_DESKTOP_TAILSCALE_PORT: String(tail.port) } });
  const { shell, app } = l;

  await expect.poll(() => main(app, (api) => api.discovery().tailscale.map((s) => s.name))).toEqual(["Tail Box"]);
  const svc = lanService("lan-box", "lan", lanBox);
  await main(app, (api, svc) => api.lan.up(svc), svc);
  await expect.poll(() => main(app, (api) => api.discovery().network.map((s) => s.name))).toEqual(["Lan Box"]);

  await openSuggestions(shell);
  const net = group(shell, "On your network");
  await expect(net.getByRole("option")).toHaveCount(1);
  await expect(net.getByRole("option")).toContainText("Lan Box");
  await expect(net.getByRole("option")).toContainText(`127.0.0.1:${lanBox.port} · v0.9.0`);
  const tsg = group(shell, "On Tailscale");
  await expect(tsg.getByRole("option")).toHaveCount(1);
  await expect(tsg.getByRole("option")).toContainText("Tail Box");
  await expect(tsg.getByRole("option")).toContainText(`127.0.0.1:${tail.port} · v1.2.3`);
  expect(ts.calls()[0]).toBe("status --json");

  // The same server found on the LAN too shows once, under the network (it beats Tailscale).
  await main(app, (api, svc) => api.lan.up(svc), lanService("dupe2", "dupe", dupe));
  await expect.poll(() => main(app, (api) => api.discovery().network.map((s) => s.name).sort())).toEqual(["Lan Box", "Tail Box"]);
  await expect.poll(() => main(app, (api) => api.discovery().tailscale.length)).toBe(0);
  await expect(group(shell, "On Tailscale")).toHaveCount(0);

  // Connect from the list: it is saved under its own name and leaves the found groups.
  await net.getByRole("option", { name: /Lan Box/ }).click();
  const page = await serverPage(app, lanBox.origin);
  await expect(page.locator("#name")).toHaveText("lan");
  await expect(shell.locator(".o6-rail").getByRole("button", { name: /^Lan Box: / })).toBeVisible();
  expect(await main(app, (api) => api.discovery().network.map((s) => s.name))).toEqual(["Tail Box"]);
  await shell.getByRole("button", { name: "Home: connect screen" }).click();
  await openSuggestions(shell);
  await expect(group(shell, "Saved").getByRole("option", { name: /Lan Box/ })).toHaveCount(1);
  await expect(group(shell, "On your network").getByRole("option", { name: /Lan Box/ })).toHaveCount(0);
});

test("results are live: a withdrawn server disappears; a non-ADE hit never shows", async () => {
  const a = await fixture({ name: "a", hello: { name: "Alpha", version: "1.0.0" } });
  const router = await fixture({ title: "Router" });
  l = await launch();
  const { shell, app } = l;
  await openSuggestions(shell);
  await main(app, (api, svc) => api.lan.up(svc), lanService("alpha", "alpha", a));
  await expect(group(shell, "On your network").getByRole("option", { name: /Alpha/ })).toBeVisible();
  await main(app, (api, svc) => api.lan.up(svc), lanService("router2", "router", router));
  await main(app, (api) => api.scanDiscovery());
  await expect(group(shell, "On your network").getByRole("option")).toHaveCount(1);
  await main(app, (api) => api.lan.down("alpha"));
  await expect(group(shell, "On your network")).toHaveCount(0);
  await expect(group(shell, "On Tailscale")).toHaveCount(0);
});

test("blocked multicast and a missing or stopped Tailscale are silent: no groups, no errors", async () => {
  const stopped = fakeTailscale(statusJson({ state: "Stopped", peers: [peer("x", "127.0.0.1")] }));
  l = await launch({ pathFirst: [stopped.bin], isolatedPath: true, tailscale: true });
  const { shell, app } = l;
  await main(app, (api) => api.lan.fail("addMembership EADDRNOTAVAIL"));
  await expect.poll(() => stopped.calls().length).toBeGreaterThan(0);
  await openSuggestions(shell);
  await expect(group(shell, "On your network")).toHaveCount(0);
  await expect(group(shell, "On Tailscale")).toHaveCount(0);
  await expect(shell.getByRole("group", { name: "This computer" })).toBeVisible();
  await expect(shell.locator('[role="alert"]')).toHaveCount(0);
});

test("nothing scans while you work in a server; focus and Home bring it back", async () => {
  const a = await fixture({ name: "a", hello: { name: "Alpha", version: "1.0.0" } });
  const ts = fakeTailscale(statusJson({ peers: [] }));
  l = await launch({ pathFirst: [ts.bin], isolatedPath: true, tailscale: true });
  const { shell, app } = l;
  await expect.poll(() => main(app, (api) => api.lan.starts())).toBe(1);
  await expect.poll(() => ts.calls().length).toBeGreaterThan(0);
  await connectByAddress(shell, a.origin);
  await serverPage(app, a.origin);
  await expect.poll(() => main(app, (api) => api.discovery().running)).toBe(false);
  expect(await main(app, (api) => api.lan.stops())).toBe(1);
  const calls = ts.calls().length;
  await shell.waitForTimeout(1000);
  expect(ts.calls().length).toBe(calls);

  await shell.getByRole("button", { name: "Home: connect screen" }).click();
  await expect.poll(() => main(app, (api) => api.discovery().running)).toBe(true);
  await expect.poll(() => ts.calls().length).toBeGreaterThan(calls);
  expect(await main(app, (api) => api.lan.starts())).toBe(2);
});

test("the rail monogram for an address-only server is # and the last number, never a digit", async () => {
  const a = await fixture({ name: "alpha" }); // an older ADE: no hello, so no name
  l = await launch();
  const { shell } = l;
  await connectByAddress(shell, a.origin);
  await serverPage(l.app, a.origin);
  await expect(shell.locator(".o6-rail .mg").first()).toHaveText("#1");
});

test("an agent that needs you shows as a count on the rail, only for servers you aren't viewing", async () => {
  const a = await fixture({ name: "alpha", pending: 2, hello: { name: "Alpha" } });
  const b = await fixture({ name: "bravo", hello: { name: "Bravo" } });
  l = await launch({ env: { ADE_DESKTOP_ATTENTION_MS: "250" } });
  const { shell, app } = l;
  const opened = async (f: Fixture) => {
    const res = await shell.evaluate((o) => window.adeDesktop.connectAddress(o), f.origin);
    expect(res.ok).toBe(true);
    await serverPage(app, f.origin);
  };
  await opened(a);
  await opened(b); // alpha is now in the background
  const alpha = shell.locator(".o6-rail").getByRole("button", { name: /^Alpha: / });
  await expect(alpha.locator('[data-role="attention"]')).toHaveText("2");
  await expect(alpha).toHaveAttribute("aria-label", /2 waiting for you/);
  await expect(shell.locator('.o6-rail [data-role="attention"]')).toHaveCount(1); // bravo has none

  a.setPending(1);
  await expect(alpha.locator('[data-role="attention"]')).toHaveText("1");
  // Viewing it clears the badge (its own UI shows what waits), and it isn't polled meanwhile.
  await alpha.click();
  await expect(shell.locator('.o6-rail [data-role="attention"]')).toHaveCount(0);
  const bootstrapHits = () => a.hits.filter((h) => h === "GET /api/bootstrap").length;
  await shell.waitForTimeout(500);
  const before = bootstrapHits();
  await shell.waitForTimeout(900);
  expect(bootstrapHits()).toBe(before);
});
