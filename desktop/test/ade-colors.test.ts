import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { blockBody, customProps, generateAdeColors, STYLES } from "../scripts/ade-colors.mjs";

const styles = readFileSync(STYLES, "utf8");

/** Independent reading of src/styles.css: every `--name: value;` line inside a block. */
function sourceDecls(selector: string): Map<string, string> {
  const start = styles.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, selector);
  const end = styles.indexOf("\n}", start);
  const out = new Map<string, string>();
  for (const line of styles.slice(start, end).split("\n")) {
    const m = /^\s{2}(--[\w-]+):\s*(.+);\s*$/.exec(line);
    if (m) out.set(m[1] as string, (m[2] as string).trim());
  }
  return out;
}

test("generated light and dark colours equal src/styles.css exactly", () => {
  const css = generateAdeColors(styles);
  const light = new Map<string, string>(customProps(blockBody(css.replace(/^[^\n]*\n:root \{[^}]*\}\n/, ""), ":root") ?? ""));
  const dark = new Map<string, string>(customProps(blockBody(css, ':root[data-theme="dark"]') ?? ""));
  for (const [selector, generated] of [
    [":root", light],
    [':root[data-theme="dark"]', dark],
  ] as const) {
    const source = sourceDecls(selector);
    assert.ok(source.size > 20, `${selector} has declarations`);
    assert.deepEqual([...generated.entries()].sort(), [...source.entries()].sort(), selector);
  }
  for (const name of ["--background", "--surface", "--foreground", "--accent", "--danger", "--scrim", "--deck"]) {
    assert.ok(light.has(name), `light ${name}`);
    assert.ok(dark.has(name), `dark ${name}`);
  }
});

test("only sizes and fonts come from @theme, never a Tailwind colour alias", () => {
  const css = generateAdeColors(styles);
  const themeBlock = /^[^\n]*\n:root \{([^}]*)\}/.exec(css)?.[1] ?? "";
  const names = customProps(themeBlock).map(([n]) => n);
  assert.ok(names.includes("--text-ui") && names.includes("--text-caption"));
  assert.ok(names.every((n: string) => /^--(text|font|radius)-/.test(n)), names.join(","));
});
