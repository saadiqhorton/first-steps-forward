// `npm run desktop` / `npm run desktop:dist`: one command for ADE Desktop from a fresh clone.
// Installs desktop/ dependencies only when missing (npm ci), then runs the chosen desktop script.
// Downloads stay in desktop/.cache (desktop/scripts/run.mjs sets that), never ~/.cache.
import crossSpawn from "cross-spawn";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { desktopInstallArgs, desktopRunArgs, desktopTarget } from "../src/local/desktop-launch.mjs";

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "desktop");
const [mode = "dev", ...extra] = process.argv.slice(2);
const picked = desktopTarget(mode);
if (!picked.ok) {
  console.error(picked.usage);
  process.exit(2);
}
// cross-spawn runs npm (a .cmd shim on Windows) with every argument escaped; no shell is used.
const run = (args) => crossSpawn.sync("npm", args, { stdio: "inherit", shell: false }).status ?? 1;

if (!existsSync(path.join(desktop, "node_modules", "electron"))) {
  console.log("Installing ADE Desktop's dependencies (first run only)...");
  const code = run(desktopInstallArgs(desktop));
  if (code) process.exit(code);
}
process.exit(run(desktopRunArgs(desktop, picked.target, extra)));
