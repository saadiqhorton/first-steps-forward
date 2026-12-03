import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const executablePath = process.env.ADE_TEST_CHROMIUM || "/usr/bin/chromium";
// Browser zooms people really use. Below 100% a fixed line-height rounds down and lifts the label.
const ZOOMS = [0.9, 1, 1.25];
// A label may sit this far off the button's centre, in CSS px: sub-pixel text snapping, not a lift.
const TOLERANCE = 0.6;

async function sourceFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sourceFiles(full)));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/**
 * Every class string in the app that styles a button with btn-quiet or btn-amber.
 * Template strings resolve `${CONST}` from a string const in the same file and take
 * both branches of `${cond ? "a" : "b"}`.
 */
// Not text buttons: icon-only squares, and the composer's two-line agent chip whose lines set leading-4.
// `agent-chip`: the two-line agent/model picker chip (Composer, Customize update notice), not a
// single-line text button.
const NOT_TEXT_BUTTON = /(^|\s)(size-\d+|p-1\.5|agent-chip)(\s|$)/;

export async function buttonClassStrings(root = "src") {
  const found = new Map();
  for (const file of await sourceFiles(root)) {
    const text = await readFile(file, "utf8");
    const consts = Object.fromEntries(
      [...text.matchAll(/const\s+([A-Z_a-z]\w*)\s*=\s*\n?\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]),
    );
    const literals = [
      ...[...text.matchAll(/"([^"\n]*\bbtn-(?:quiet|amber)\b[^"\n]*)"/g)].map((m) => [m[1]]),
      ...[...text.matchAll(/\{`([^`\n]*\bbtn-(?:quiet|amber)\b[^`\n]*)`\}/g)].map((m) =>
        expand(m[1], consts),
      ),
      // A ternary that picks the skin, followed by a plain class list in the template.
      ...[...text.matchAll(/\{`\$\{[^}\n]*\?\s*"([^"]*)"\s*:\s*"([^"]*)"\}([^`\n]*)`\}/g)]
        .filter((m) => /btn-(quiet|amber)/.test(m[1] + m[2]))
        .map((m) => expand(`${m[1]}${m[3]}`, consts).concat(expand(`${m[2]}${m[3]}`, consts))),
    ];
    const line = (needle) => text.slice(0, text.indexOf(needle)).split("\n").length;
    for (const variants of literals)
      for (const cls of variants) {
        const clean = cls.replace(/\s+/g, " ").trim();
        if (!/\bbtn-(quiet|amber)\b/.test(clean) || NOT_TEXT_BUTTON.test(clean)) continue;
        if (found.has(clean)) continue;
        found.set(clean, `${path.relative(".", file)}:${line(variants[0].split("$")[0])}`);
      }
  }
  return found;
}

function expand(template, consts) {
  let variants = [template];
  for (;;) {
    const next = [];
    let changed = false;
    for (const v of variants) {
      const m = v.match(/\$\{([^{}]*)\}/);
      if (!m) {
        next.push(v);
        continue;
      }
      changed = true;
      const inner = m[1].trim();
      const ternary = inner.match(/\?\s*"([^"]*)"\s*:\s*"([^"]*)"$/);
      const options = ternary
        ? [ternary[1], ternary[2]]
        : consts[inner] !== undefined
          ? [consts[inner]]
          : [""];
      for (const option of options) next.push(v.replace(m[0], option));
    }
    variants = next;
    if (!changed) return variants;
  }
}

async function startFixture(t, classes) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ade-button-alignment-"));
  await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
  await writeFile(
    path.join(root, "index.html"),
    '<div id="root" style="background:var(--background);color:var(--foreground)"></div><script type="module" src="/fixture.jsx"></script>',
  );
  // The class strings are written into the module so Tailwind generates every utility they use.
  await writeFile(
    path.join(root, "fixture.jsx"),
    `import React from "react";
     import {createRoot} from "react-dom/client";
     import "@/styles.css";
     const CLASSES = ${JSON.stringify(classes, null, 1)};
     createRoot(document.getElementById("root")).render(
       <div style={{display:"grid",gap:12,padding:16,justifyItems:"start"}}>
         {CLASSES.map((cls, i) => <button key={i} type="button" data-i={i} className={cls}>Test label</button>)}
       </div>,
     );`,
  );
  const server = await createServer({
    configFile: false,
    root,
    publicDir: path.resolve("public"),
    cacheDir: path.join(root, ".vite-cache"),
    logLevel: "silent",
    plugins: [react(), (await import("@tailwindcss/vite")).default()],
    resolve: {
      alias: [{ find: "@", replacement: path.resolve("src") }],
      dedupe: ["react", "react-dom"],
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      fs: {
        allow: [path.resolve("src"), root, path.resolve("node_modules"), path.resolve("public")],
      },
    },
  });
  await server.listen();
  t.after(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  return server.resolvedUrls.local[0];
}

/** Height and label offset of each fixture button at one real device scale (zoom). */
async function measure(url, zoom, count) {
  // Playwright's emulated scale keeps 100% font rounding; only the real flag rounds like browser zoom.
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", `--force-device-scale-factor=${zoom}`],
  });
  try {
    const page = await browser.newPage({ viewport: null });
    await page.goto(url);
    await page.locator(`[data-i="${count - 1}"]`).waitFor();
    await page.evaluate(() => document.fonts.ready);
    return await page.evaluate(() =>
      [...document.querySelectorAll("button[data-i]")].map((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const label = range.getBoundingClientRect();
        const box = button.getBoundingClientRect();
        return {
          height: Math.round(box.height * 100) / 100,
          offset: Math.round((label.y + label.height / 2 - (box.y + box.height / 2)) * 100) / 100,
        };
      }),
    );
  } finally {
    await browser.close();
  }
}

test("Every btn-quiet and btn-amber text button takes a size utility, not hand sizing", async () => {
  const found = await buttonClassStrings();
  const handSized = [...found]
    .filter(([cls]) =>
      /(^|\s)(py-\S+|h-[679]|text-(xs|ui|caption|sm|\(length:--text-\S+\)))(\s|$)/.test(cls),
    )
    .filter(([cls]) => !/\bbtn-(xs|sm|md)\b/.test(cls))
    .map(([cls, where]) => `${where}: "${cls}"`);
  assert.deepEqual(
    handSized,
    [],
    "Use btn-xs (24px), btn-sm (28px) or btn-md (36px) from src/styles.css.",
  );
});

test(
  "Every btn-quiet and btn-amber button keeps its label centred at 90%, 100% and 125% zoom",
  { skip: !existsSync(executablePath) },
  async (t) => {
    const found = await buttonClassStrings();
    const classes = [...found.keys()];
    assert.ok(classes.length > 50, `expected the app's buttons, found ${classes.length}`);
    const url = await startFixture(t, classes);
    const report = [];
    for (const zoom of ZOOMS) {
      const results = await measure(url, zoom, classes.length);
      results.forEach((result, i) =>
        report.push({ zoom, where: found.get(classes[i]), cls: classes[i], ...result }),
      );
    }
    if (process.env.ADE_BUTTON_REPORT)
      await writeFile(process.env.ADE_BUTTON_REPORT, JSON.stringify(report, null, 1));
    const off = report
      .filter((row) => Math.abs(row.offset) > TOLERANCE)
      .map(
        (row) =>
          `${row.where} at ${row.zoom * 100}%: label ${row.offset}px off centre in "${row.cls}"`,
      );
    assert.deepEqual(off, [], "Size these buttons with btn-xs, btn-sm or btn-md (src/styles.css).");
  },
);
