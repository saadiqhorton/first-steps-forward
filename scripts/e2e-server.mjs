// Starts the production build for the e2e suite with a throwaway HOME, so ADE's data
// dir (~/.ade) is a fresh empty one under the repo's gitignored test-tmp/ and the
// developer's real data is never read or written. The port comes from e2e's {port}.
// `npm run build` must have run first (it produces .output/public).
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const base = path.join(repo, "test-tmp");
mkdirSync(base, { recursive: true });
const home = mkdtempSync(path.join(base, "e2e-home-"));
const cleanup = () => rmSync(home, { recursive: true, force: true });
process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));
// os.homedir() reads USERPROFILE on Windows, HOME elsewhere. Set both before importing ADE.
process.env.HOME = home;
process.env.USERPROFILE = home;
// With E2E_FAKE_AGENT=1 (e2e.agent.config.ts only), a deterministic fake `opencode` goes first
// on this server's PATH, so agent tests run real ADE turns with no model or account, and
// "Customize ADE" copies a tiny stand-in source instead of this repo (no network, no `npm ci`
// of 700 MB). The other suite keeps the pristine "no agent, no customization" profile.
if (process.env.E2E_FAKE_AGENT === "1") {
  process.env.PATH = [path.join(repo, "tests", "support", "fake-agent", "bin"), process.env.PATH]
    .filter(Boolean)
    .join(path.delimiter);
  process.env.ADE_SELF_STOCK_SOURCE = path.join(repo, "tests", "support", "fake-stock");
}

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port <= 0 || port === 3100) {
  console.error(
    `e2e-server: refusing to start on port "${process.env.PORT}" (need an alternate port, never 3100)`,
  );
  process.exit(1);
}

const { launchAde } = await import("../src/local/launch.mjs");
await launchAde({ port, staticDir: path.join(repo, ".output", "public") });
