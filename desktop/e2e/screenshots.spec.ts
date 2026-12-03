// Screenshots for review, light and dark: the connect screen, and a fixture server open
// in the rail.
import { expect, test } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { startFixture } from "../test/fixtures/ade-fixture.ts";
import { DESKTOP, connectByAddress, launch, main, serverPage } from "./helpers.ts";

const OUT = path.join(DESKTOP, "test-results", "screens");

test("connect screen and a server in the rail, light and dark", async () => {
  mkdirSync(OUT, { recursive: true });
  const a = await startFixture({ name: "studio-mac" });
  const b = await startFixture({ name: "home-server" });
  const l = await launch();
  try {
    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));
    await connectByAddress(l.shell, a.origin);
    await serverPage(l.app, a.origin);
    await l.shell.getByRole("button", { name: "Add a server" }).click();
    await connectByAddress(l.shell, b.origin);
    const page = await serverPage(l.app, b.origin);
    await expect(page.locator("#name")).toHaveText("home-server");

    const capture = async (file: string) => {
      await l.shell.mouse.move(900, 500);
      await l.shell.waitForTimeout(400);
      const png = await l.app.evaluate(async ({ BrowserWindow }) => {
        const img = await BrowserWindow.getAllWindows()[0]!.capturePage();
        return img.toPNG().toString("base64");
      });
      writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
    };
    for (const theme of ["light", "dark"] as const) {
      await l.app.evaluate(({ nativeTheme }, t) => {
        nativeTheme.themeSource = t;
      }, theme);
      // Headless runs don't relay nativeTheme to pages; emulate the media query as well.
      for (const w of l.app.windows()) await w.emulateMedia({ colorScheme: theme });
      await expect(l.shell.locator("html")).toHaveAttribute("data-theme", theme);
      await l.shell.evaluate(() => window.adeDesktop.open(window.document.querySelector<HTMLElement>(".o6-item[data-rail-id]")?.dataset["railId"] ?? ""));
      await expect.poll(() => main(l.app, (api) => api.views().some((v) => v.visible))).toBe(true);
      // A window capture doesn't include child views: draw the view's own capture into the
      // stage first (the same still image the shell shows under its menus).
      await l.shell.evaluate(async () => {
        const url = await window.adeDesktop.snapshot();
        if (!url) throw new Error("no snapshot of the server view");
        const img = document.createElement("img");
        img.className = "stage-snap";
        img.src = url;
        document.querySelector(".stage")?.append(img);
        await img.decode();
      });
      await capture(`server-in-rail-${theme}.png`);
      await l.shell.evaluate(() => document.querySelector(".stage .stage-snap")?.remove());
      await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
      await expect(l.shell.locator(".ab-tile")).toHaveCount(2);
      await capture(`connect-screen-${theme}.png`);
    }
  } finally {
    await l.close();
    await a.close();
    await b.close();
  }
});
