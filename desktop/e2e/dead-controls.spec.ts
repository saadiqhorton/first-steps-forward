// Dead-control sweep of the rail and the connect screen, like the workshop's check: in
// each state, activate every visible, enabled control one at a time (click, or type into
// a text field) from a fresh copy of that state, and require something to change: the
// shell's DOM, a field's value, or the app's state. Focus alone does not count, and
// tooltips are left out of the comparison so hovering can't make a dead button look alive.
import { expect, test } from "@playwright/test";
import path from "node:path";
import { startFixture, type Fixture } from "../test/fixtures/ade-fixture.ts";
import { writeFakeBin } from "../test/fixtures/fake-ade.ts";
import { statusJson } from "../test/fixtures/tailscale-status.ts";
import { launch, main, tmpRoot, writeFakeTailscale, type Launched } from "./helpers.ts";
import { sweepControls } from "./sweep.ts";

let l: Launched | null = null;
const fixtures: Fixture[] = [];
test.afterAll(async () => {
  await l?.close();
  await Promise.all(fixtures.map((f) => f.close()));
});

test("every visible control on the rail and connect screen does something", async () => {
  test.setTimeout(900_000);
  const a = await startFixture({ name: "alpha" });
  const b = await startFixture({ name: "bravo" });
  fixtures.push(a, b);
  // Discovery sources: a fake tailscale (one peer answering on `t`) and a fake mDNS hit (`n`).
  const t = await startFixture({ name: "tail", hello: { name: "Tail Box", version: "1.2.3" } });
  const n = await startFixture({ name: "lan", hello: { name: "Lan Box", version: "0.9.0" } });
  fixtures.push(t, n);
  const root = tmpRoot();
  const bin = writeFakeBin(path.join(root, "bin"), ["ade"]);
  writeFakeTailscale(
    bin,
    statusJson({ peers: [{ host: "tail-box", dns: "tail-box.tail1234.ts.net.", ips: ["127.0.0.1"], online: true }] }),
    path.join(root, "ts.log"),
  );
  l = await launch({ pathFirst: [bin], isolatedPath: true, tailscale: true, env: { ADE_DESKTOP_TAILSCALE_PORT: String(t.port) } });
  const { shell, app } = l;
  await main(app, (api, port) => api.lan.up({ key: "lan", name: "lan", host: "lan.local", port, addresses: ["127.0.0.1"] }), n.port);
  await expect.poll(() => main(app, (api) => [api.discovery().network.length, api.discovery().tailscale.length])).toEqual([1, 1]);

  const connect = async (origin: string) => {
    const res = await shell.evaluate((o) => window.adeDesktop.connectAddress(o), origin);
    expect(res.ok).toBe(true);
    await expect.poll(() => main(app, (api) => api.views().filter((v) => v.painted).length)).toBeGreaterThan(0);
  };
  const two = async () => {
    await connect(a.origin);
    await connect(b.origin);
  };
  const rail = (name: string) => shell.locator(".o6-rail").getByRole("button", { name: new RegExp(`^${name.replace(/[.:]/g, "\\$&")}: `) });

  const states: [string, () => Promise<void>][] = [
    ["Home, nothing saved", async () => {}],
    ["Home with On your network and On Tailscale listed", async () => {
      await shell.getByRole("combobox").click();
      await expect(shell.getByRole("group", { name: "On your network" })).toBeVisible();
      await expect(shell.getByRole("group", { name: "On Tailscale" })).toBeVisible();
    }],
    ["Home with suggestions open", async () => {
      await two();
      await shell.evaluate(() => window.adeDesktop.home());
      await shell.getByRole("combobox").click();
    }],
    ["Home with suggestions filtered", async () => {
      await two();
      await shell.evaluate(() => window.adeDesktop.home());
      await shell.getByRole("combobox").fill("127");
    }],
    ["a server open", two],
    ["rail menu open", async () => {
      await two();
      await rail("127.0.0.1").click({ button: "right" });
    }],
    ["title-bar menu open", async () => {
      await two();
      await shell.getByRole("button", { name: /menu$/ }).click();
    }],
    ["Recent tile menu open", async () => {
      await two();
      await shell.evaluate(() => window.adeDesktop.home());
      await shell.getByRole("button", { name: "Manage 127.0.0.1", exact: true }).click();
    }],
    ["confirm open", async () => {
      await two();
      await rail("127.0.0.1").click({ button: "right" });
      await shell.getByRole("menuitem", { name: "Remove from rail" }).click();
    }],
    ["ADE running on this computer", async () => {
      await shell.evaluate(() => window.adeDesktop.startLocal(false));
      await shell.evaluate(() => window.adeDesktop.home());
      await expect(shell.locator('[data-srv="local"]')).toContainText("Running");
    }],
    ["This computer connected", async () => {
      await shell.evaluate(() => window.adeDesktop.startLocal(false));
      await shell.evaluate(() => window.adeDesktop.open("local"));
      await expect.poll(() => main(app, (api) => api.views().filter((v) => v.painted).length)).toBe(1);
      await shell.evaluate(() => window.adeDesktop.home());
    }],
  ];

  await sweepControls({ l, states, minTested: 40 });
});
