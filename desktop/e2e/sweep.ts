// The dead-control sweep, shared by the dead-control specs: in each state, activate every
// visible, enabled control one at a time (click, or type into a text field) from a fresh copy
// of that state, and require something to change: the shell's DOM, a field's value, or the
// app's state. Focus alone does not count, and tooltips are left out of the comparison so
// hovering can't make a dead button look alive.
import { expect } from "@playwright/test";
import type { Launched } from "./helpers.ts";
import { main } from "./helpers.ts";

export const CONTROLS = "button, [role=button], [role=tab], [role=menuitem], [role=option], a[href], input";

export async function sweepControls({
  l,
  states,
  minTested,
  beforeEach = async () => {},
}: {
  l: Launched;
  states: [string, () => Promise<void>][];
  minTested: number;
  /** Extra clean-up after the app's own reset and before each state's set-up. */
  beforeEach?: () => Promise<void>;
}): Promise<void> {
  const { shell, app } = l;
  const prepBase = async (setup: () => Promise<void>) => {
    await main(app, (api) => api.reset());
    await beforeEach();
    await shell.reload();
    await expect(shell.locator(".shell[data-platform]")).toBeVisible();
    await expect(shell.locator('[data-srv="local"]')).not.toContainText("Checking…");
    await setup();
    await shell.waitForTimeout(150);
  };
  const tag = () =>
    shell.evaluate((sel) => {
      document.querySelectorAll("[data-dc]").forEach((e) => e.removeAttribute("data-dc"));
      let n = 0;
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        if (el.closest("[inert]") || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
        if (el instanceof HTMLInputElement && el.readOnly) continue;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!r.width || !r.height || cs.visibility === "hidden" || cs.display === "none") continue;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) continue;
        el.setAttribute("data-dc", String(n++));
      }
      return n;
    }, CONTROLS);
  const describe = (i: number) =>
    shell.evaluate((idx) => {
      const el = document.querySelector<HTMLElement>(`[data-dc="${idx}"]`);
      if (!el) return null;
      const current =
        el.getAttribute("aria-selected") === "true" ||
        el.getAttribute("aria-pressed") === "true" ||
        ["true", "page"].includes(el.getAttribute("aria-current") ?? "");
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
      return { name, tag: el.tagName, type: (el as HTMLInputElement).type ?? "", current };
    }, i);
  const signature = async () => {
    const dom = await shell.evaluate(() => {
      const root = document.querySelector(".shell")?.cloneNode(true) as HTMLElement;
      root.querySelectorAll("[role=tooltip]").forEach((t) => t.remove());
      const values = [...document.querySelectorAll("input")].map((x) => `${x.type}:${x.value}:${x.checked}`).join("|");
      return root.innerHTML.replace(/ data-dc="\d+"/g, "") + "##" + values;
    });
    const st = await main(app, (api) => {
      const s = api.state();
      return JSON.stringify({
        active: s.active,
        servers: s.servers.map((v) => [v.id, v.onRail, v.connected, v.live, v.lastUsed, v.paired, v.certChanged, v.status]),
        prompt: s.prompt?.id ?? null,
        local: s.local.status,
        ext: api.externalOpened().length,
      });
    });
    return dom + "##" + st;
  };

  const dead: string[] = [];
  let tested = 0;
  for (const [stateName, setup] of states) {
    await prepBase(setup);
    const n = await tag();
    expect(n, `controls in "${stateName}"`).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      if (i) {
        await prepBase(setup);
        await tag();
      }
      const info = await describe(i);
      if (!info || info.current) continue;
      const before = await signature();
      const el = shell.locator(`[data-dc="${i}"]`);
      try {
        if (info.tag === "INPUT" && !["checkbox", "radio"].includes(info.type)) {
          await el.click({ timeout: 3000 });
          await shell.keyboard.type("x");
        } else await el.click({ timeout: 3000 });
      } catch {
        dead.push(`[${stateName}] "${info.name}" could not be activated`);
        continue;
      }
      await shell.waitForTimeout(300);
      tested++;
      if ((await signature()) === before) dead.push(`[${stateName}] "${info.name}" (${info.tag.toLowerCase()}) changed nothing`);
    }
  }
  console.log(`dead-control sweep: ${tested} controls activated across ${states.length} states`);
  expect(dead).toEqual([]);
  expect(tested).toBeGreaterThan(minTested);
}
