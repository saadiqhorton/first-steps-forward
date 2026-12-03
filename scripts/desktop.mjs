// `npm run desktop` / `npm run desktop:dist`: one command for ADE Desktop from a fresh clone.
// Installs desktop/ dependencies only when missing (npm ci), then runs the chosen desktop script.
// Downloads stay in desktop/.cache (desktop/scripts/run.mjs sets that), never ~/.cache.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "desktop");
const [mode = "dev", ...extra] = process.argv.slice(2);
const target = {
  dev: "dev",
  dist: `dist:${{ linux: "linux", win32: "win", darwin: "mac" }[process.platform]}`,
}[mode];
if (!target || target.endsWith(":undefined")) {
  console.error(
    `Usage: node scripts/desktop.mjs [dev|dist] (dist is not supported on ${process.platform})`,
  );
  process.exit(2);
}
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const run = (args) =>
  spawnSync(npm, ["--prefix", desktop, ...args], {
    stdio: "inherit",
    shell: process.platform === "win32",
  }).status ?? 1;

if (!existsSync(path.join(desktop, "node_modules", "electron"))) {
  console.log("Installing ADE Desktop's dependencies (first run only)...");
  const code = run(["ci"]);
  if (code) process.exit(code);
}
process.exit(run(["run", target, ...(extra.length ? ["--", "--", ...extra] : [])]));
