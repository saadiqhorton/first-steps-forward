// Generates the shell's semantic colour tokens from ADE's own src/styles.css at build
// time, so the desktop never hand-copies a colour. It takes the custom properties of:
//   - the `@theme inline` block: only --text-*, --font-* and --radius-* (sizes that live
//     only there, like --text-ui and --text-caption);
//   - the plain `:root` block (the workbench palette and the semantic names);
//   - the `:root[data-theme="dark"]` block.
// The output is custom-property definitions only; test/ade-colors.test.ts proves every
// one equals the source.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const REPO = path.dirname(DESKTOP);
export const STYLES = path.join(REPO, "src", "styles.css");
export const OUT = path.join(DESKTOP, "renderer", "generated", "ade-colors.css");

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/**
 * Body of the first top-level block whose selector matches `selector` exactly.
 * @param {string} css
 * @param {string} selector
 * @returns {string | null}
 */
export function blockBody(css, selector) {
  const text = stripComments(css);
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") {
      if (depth === 0) {
        const head = text.slice(start, i).trim();
        if (head === selector) {
          let d = 1;
          let j = i + 1;
          for (; j < text.length && d > 0; j++) {
            if (text[j] === "{") d++;
            else if (text[j] === "}") d--;
          }
          return text.slice(i + 1, j - 1);
        }
      }
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) start = i + 1;
    } else if (ch === ";" && depth === 0) {
      start = i + 1;
    }
  }
  return null;
}

/**
 * Top-level `--name: value` declarations of a block body, in order.
 * @param {string} body
 * @returns {Array<[string, string]>}
 */
export function customProps(body) {
  const out = [];
  let depth = 0;
  let paren = 0;
  let cur = "";
  for (const ch of stripComments(body)) {
    if (ch === "{") depth++;
    if (ch === "}") {
      depth--;
      cur = "";
      continue;
    }
    if (depth > 0) continue;
    if (ch === "(") paren++;
    if (ch === ")") paren--;
    if (ch === ";" && paren === 0) {
      const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(cur);
      if (m) out.push([m[1], m[2].replace(/\s+/g, " ")]);
      cur = "";
      continue;
    }
    cur += ch;
  }
  return out;
}

const THEME_KEEP = /^--(text|font|radius)-/;

export function adeColorBlocks(stylesCss) {
  const theme = blockBody(stylesCss, "@theme inline");
  const light = blockBody(stylesCss, ":root");
  const dark = blockBody(stylesCss, ':root[data-theme="dark"]');
  if (!theme || !light || !dark) throw new Error("src/styles.css no longer has @theme inline, :root and the dark :root block");
  return {
    theme: customProps(theme).filter(([name]) => THEME_KEEP.test(name)),
    light: customProps(light),
    dark: customProps(dark),
  };
}

/**
 * @param {string} stylesCss
 * @returns {string}
 */
export function generateAdeColors(stylesCss) {
  const { theme, light, dark } = adeColorBlocks(stylesCss);
  const decls = (list) => list.map(([n, v]) => `  ${n}: ${v};`).join("\n");
  return [
    "/* Generated from src/styles.css by desktop/scripts/ade-colors.mjs. Do not edit. */",
    `:root {\n${decls(theme)}\n}`,
    `:root {\n${decls(light)}\n}`,
    `:root[data-theme="dark"] {\n${decls(dark)}\n}`,
    "",
  ].join("\n");
}

export function writeAdeColors(out = OUT) {
  const css = generateAdeColors(readFileSync(STYLES, "utf8"));
  mkdirSync(path.dirname(out), { recursive: true });
  let current = null;
  try {
    current = readFileSync(out, "utf8");
  // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
  } catch {
    /* first build */
  }
  if (current !== css) writeFileSync(out, css);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(writeAdeColors());
}
