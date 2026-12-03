// Labels stay centred at 90% zoom (the user's zoom), like ADE's ui-alignment test: every
// visible button and menu item's text sits within 0.6px of its control's vertical centre.
import { expect, test } from "@playwright/test";
import { startFixture } from "../test/fixtures/ade-fixture.ts";
import { connectByAddress, launch, serverPage } from "./helpers.ts";

const offCentre = () =>
  [...document.querySelectorAll<HTMLElement>(".btn-xs, .btn-sm, .btn-md, .m-mi[role=menuitem], .tb-title, .sp")]
    .filter((el) => el.getBoundingClientRect().height > 0 && el.textContent?.trim())
    .map((el) => {
      const range = document.createRange();
      const text = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!text.length) return null;
      range.setStartBefore(text[0]!);
      range.setEndAfter(text[text.length - 1]!);
      const t = range.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const off = Math.abs((t.top + t.bottom) / 2 - (b.top + b.bottom) / 2);
      return off > 0.6 ? `${el.className} "${el.textContent?.trim()}" off by ${off.toFixed(2)}px` : null;
    })
    .filter(Boolean);

test("labels are centred at 90% zoom", async () => {
  const a = await startFixture({ name: "alpha" });
  const l = await launch();
  try {
    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(0.9));
    await connectByAddress(l.shell, a.origin);
    await serverPage(l.app, a.origin);
    await l.shell.getByRole("button", { name: "127.0.0.1 menu" }).click();
    expect(await l.shell.evaluate(offCentre)).toEqual([]);
    await l.shell.keyboard.press("Escape");
    await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
    await l.shell.getByRole("button", { name: "Manage 127.0.0.1" }).click();
    const checked = await l.shell.evaluate(() => document.querySelectorAll(".btn-sm, .m-mi").length);
    expect(checked).toBeGreaterThan(2);
    expect(await l.shell.evaluate(offCentre)).toEqual([]);
    await l.shell.getByRole("combobox").click();
    expect(await l.shell.evaluate(offCentre)).toEqual([]);
  } finally {
    await l.close();
    await a.close();
  }
});
