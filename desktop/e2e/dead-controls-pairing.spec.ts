// The dead-control sweep (see sweep.ts) over the pairing UI: the ADE password step, its error
// state, the paired-server menus and confirmations, the "removed this device" step and the
// "isn't the server you paired with" card. Against a real ADE (see real-ade.ts).
import { expect, test } from "@playwright/test";
import { connectByAddress, launch, main, serverPage, type Launched } from "./helpers.ts";
import { PASSWORD, removeAllDevices, startRealAde, type RealAde } from "./real-ade.ts";
import { sweepControls } from "./sweep.ts";

let l: Launched | null = null;
let ade: RealAde | null = null;
test.afterAll(async () => {
  await l?.close();
  await ade?.stop();
});

test("every visible control in the password step and the pairing states does something", async () => {
  test.setTimeout(900_000);
  const a = await startRealAde();
  ade = a;
  l = await launch({ env: { ADE_DESKTOP_TEST_KEYRING: "ok" } });
  const { shell, app } = l;
  const card = shell.locator('[data-role="pw-card"]');
  const settled = () => expect.poll(() => main(app, (api) => api.views().filter((v) => v.painted).length)).toBeGreaterThan(0);
  const idOf = () => main(app, (api) => api.state().servers.find((s) => !s.isLocal)?.id as string);

  const openStep = async () => {
    await connectByAddress(shell, a.origin);
    await expect(card).toBeVisible();
  };
  const paired = async (remember = true) => {
    await openStep();
    await shell.locator("#pw-in").fill(PASSWORD);
    await card.getByRole("checkbox", { name: /Remember this device/ }).setChecked(remember);
    await card.getByRole("button", { name: "Connect", exact: true }).click();
    await serverPage(app, a.httpsOrigin);
    await settled();
  };
  const closedAndHome = async () => {
    const id = await idOf();
    await shell.evaluate((sid) => window.adeDesktop.disconnect(sid), id);
    await shell.evaluate(() => window.adeDesktop.home());
    return id;
  };
  const certChanged = async () => {
    await paired();
    const id = await closedAndHome();
    await main(app, (api, sid) => api.repin(sid, "00".repeat(32)), id);
    await shell.evaluate((sid) => window.adeDesktop.open(sid), id);
    await expect(shell.locator('[data-role="cert-changed"]')).toBeVisible({ timeout: 15_000 });
  };

  const states: [string, () => Promise<void>][] = [
    ["password step", openStep],
    ["password step with a password typed and shown", async () => {
      await openStep();
      await shell.locator("#pw-in").fill("something typed");
      await card.getByRole("button", { name: "Show password" }).click();
    }],
    ["password step for a saved server whose device was forgotten", async () => {
      await paired(false);
      const id = await closedAndHome();
      await shell.evaluate((sid) => window.adeDesktop.forget(sid), id);
      await shell.evaluate((sid) => window.adeDesktop.open(sid), id);
      await expect(card).toBeVisible();
    }],
    ["removed from the server: the step asks again", async () => {
      await paired();
      const id = await closedAndHome();
      removeAllDevices(a);
      await shell.evaluate((sid) => window.adeDesktop.open(sid), id);
      await expect(card.getByRole("heading")).toContainText("removed this device", { timeout: 15_000 });
    }],
    ["a paired server open, rail menu", async () => {
      await paired();
      await shell.locator(".o6-rail [data-rail-id]").click({ button: "right" });
    }],
    ["Forget this device confirmation for a paired server", async () => {
      await paired();
      await shell.locator(".o6-rail [data-rail-id]").click({ button: "right" });
      await shell.getByRole("menuitem", { name: "Forget this device" }).click();
      await expect(shell.locator('[data-role="confirm"]')).toBeVisible();
    }],
    ["a paired server's Recent tile menu", async () => {
      await paired();
      await closedAndHome();
      await shell.getByRole("button", { name: /^Manage / }).click();
    }],
    ["certificate changed: the card", certChanged],
    ["certificate changed: Forget and pair again confirmation", async () => {
      await certChanged();
      await shell.getByRole("button", { name: "Forget and pair again" }).click();
      await expect(shell.locator('[data-role="confirm"]')).toBeVisible();
    }],
    ["certificate changed: back on Home", async () => {
      await certChanged();
      await shell.getByRole("button", { name: "Cancel" }).click();
    }],
  ];
  await sweepControls({ l, states, minTested: 25 });
});
