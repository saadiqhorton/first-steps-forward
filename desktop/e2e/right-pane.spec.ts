// ADE's right pane inside ADE Desktop, against a real ADE (see real-ade.ts). On Windows the pane
// took nearly the whole window, squeezing the conversation to a sliver, and dragging its divider
// went past the limits. Opens Home first (as the app does), moves to Conversations inside the
// page, then drags the divider hard both ways: the page keeps its 480px floor and the divider
// stops there, and dragging back shrinks the pane.
import { expect, test, type Page } from "@playwright/test";
import { launch, serverPage, type Launched } from "./helpers.ts";
import { startRealAde, type RealAde } from "./real-ade.ts";

let ade: RealAde | null = null;
let l: Launched | null = null;
test.afterEach(async () => {
  await l?.close();
  await ade?.stop();
  l = ade = null;
});

const widths = (page: Page) =>
  page.evaluate(() => {
    const w = (id: string) => Math.round(document.getElementById(id)?.getBoundingClientRect().width ?? -1);
    return { inner: window.innerWidth, main: w("shell-main"), right: w("shell-right") };
  });

async function dragDivider(page: Page, toX: number) {
  const sash = await page.locator("[role=separator]:not([aria-controls=conversations-list])").last().boundingBox();
  if (!sash) throw new Error("no divider");
  const y = sash.y + sash.height / 2;
  await page.mouse.move(sash.x + sash.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(toX, y, { steps: 20 });
  await page.mouse.up();
}

for (const zoom of [1, 0.9]) {
  test(`the right pane keeps its limits on open and while dragging (zoom ${zoom})`, async () => {
    ade = await startRealAde({ password: null, project: "p-pane", host: "127.0.0.1" });
    // "This computer": the desktop finds the ADE already running on its local port.
    l = await launch({ localPort: ade.port });
    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1920, 1000));
    await l.shell.getByRole("region", { name: "This computer" }).getByRole("button", { name: "Connect" }).click({ timeout: 20_000 });
    const page = await serverPage(l.app, ade.origin);
    await l.app.evaluate(({ webContents }, z) => {
      for (const wc of webContents.getAllWebContents()) if (/^http:\/\/(127\.0\.0\.1|localhost):/.test(wc.getURL())) wc.setZoomFactor(z);
    }, zoom);
    // Home first, as the app opens; then into the project from the page itself (no reload).
    await page.getByRole("button", { name: "Projects menu" }).click({ timeout: 20_000 });
    await page.getByRole("menuitem", { name: /^demo\b/ }).click();
    await page.waitForURL("**/p/p-pane/conversations");
    await expect(page.locator("#shell-right")).toBeVisible();
    await page.waitForTimeout(500);

    const opened = await widths(page);
    expect(opened.main, JSON.stringify(opened)).toBeGreaterThanOrEqual(480);
    expect(opened.right / (opened.main + opened.right), JSON.stringify(opened)).toBeLessThanOrEqual(0.61);

    await dragDivider(page, 10);
    const left = await widths(page);
    expect(left.main, `dragged left: ${JSON.stringify(left)}`).toBeGreaterThanOrEqual(480);
    // The pane is pixel-sized: it grows until the page reaches its floor, and no further.
    expect(left.main, `dragged left: ${JSON.stringify(left)}`).toBeLessThanOrEqual(482);
    expect(left.right, `dragged left: ${JSON.stringify(left)}`).toBeGreaterThan(opened.right);

    await dragDivider(page, left.inner - 100);
    const right = await widths(page);
    expect(right.main, `dragged right: ${JSON.stringify(right)}`).toBeGreaterThan(left.main);
  });
}
