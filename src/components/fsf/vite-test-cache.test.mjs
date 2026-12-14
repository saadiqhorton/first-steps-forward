// Every test that starts a Vite server must give it its own cacheDir. The shared
// node_modules/.vite is also used by running dev servers and other test processes; a test that
// waited on their dependency optimizer hung a full `npm test` run for 18 minutes, twice.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

async function testFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await testFiles(full)));
    else if (/\.test\.mjs$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("tests that start a Vite server give it a private cacheDir", async () => {
  const missing = [];
  for (const file of await testFiles(path.resolve("src"))) {
    const source = await readFile(file, "utf8");
    if (!/from "vite"/.test(source)) continue;
    for (const match of source.matchAll(/createServer\(\{([\s\S]*?)\n\s*\}\);/g)) {
      if (!/\bcacheDir\b/.test(match[1] ?? "")) missing.push(path.relative(process.cwd(), file));
    }
  }
  assert.deepEqual(missing, []);
});
