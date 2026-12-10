#!/usr/bin/env node
/**
 * Dump Layer-2 custom properties from src/tokens.css and semantic :root names
 * from src/styles.css into design/tokens.json (Doop / drift check).
 *
 *   node scripts/export-tokens.mjs          write the file
 *   node scripts/export-tokens.mjs --check  exit 1 if the file is stale
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(REPO, "design", "tokens.json");
const SOURCES = ["src/tokens.css", "src/styles.css"];

const DEF = /^\s*(--[\w-]+)\s*:\s*(.+?)\s*;\s*$/;

/**
 * @param {string} css
 * @returns {Record<string, string>}
 */
export function parseCustomProperties(css) {
  /** @type {Record<string, string>} */
  const tokens = {};
  for (const line of css.split(/\r?\n/)) {
    const match = DEF.exec(line);
    if (!match) continue;
    tokens[match[1]] = match[2].replace(/\s+/g, " ").trim();
  }
  return tokens;
}

export function collectTokens(repo = REPO) {
  /** @type {Record<string, string>} */
  const tokens = {};
  /** @type {string[]} */
  const sources = [];
  for (const rel of SOURCES) {
    const abs = path.join(repo, rel);
    const css = fs.readFileSync(abs, "utf8");
    sources.push(rel);
    Object.assign(tokens, parseCustomProperties(css));
  }
  const names = Object.keys(tokens).sort();
  /** @type {Record<string, string>} */
  const sorted = {};
  for (const name of names) sorted[name] = tokens[name];
  return {
    generatedFrom: sources,
    tokens: sorted,
  };
}

export function tokensJson(repo = REPO) {
  return `${JSON.stringify(collectTokens(repo), null, 2)}\n`;
}

function main() {
  const next = tokensJson();
  const check = process.argv.includes("--check");
  if (check) {
    let current = "";
    try {
      current = fs.readFileSync(OUT, "utf8");
    } catch {
      current = "";
    }
    if (current !== next) {
      console.error("design/tokens.json is stale. Run: node scripts/export-tokens.mjs");
      process.exit(1);
    }
    return;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, next);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) main();
