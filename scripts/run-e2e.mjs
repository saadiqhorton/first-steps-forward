// `npm run test:e2e [-- <e2e run args>]`: builds, then runs the e2e suite (e2e.config.ts)
// against the production build on a free port with a throwaway HOME (scripts/e2e-server.mjs).
// Never touches ~/.ade or port 3100. Argument arrays only, no shell.
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const run = (command, args, env = {}) =>
  spawnSync(command, args, {
    cwd: repo,
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: process.platform === "win32", // npx/npm are .cmd shims on Windows
  });

const build = run("npm", ["run", "build"]);
if (build.status !== 0) process.exit(build.status ?? 1);

// Anonymous usage telemetry from the runner is off; set E2E_TELEMETRY_DISABLED=0 to allow it.
// Two suites: the pristine profile, then tests/agent/ against a server with a fake agent.
const env = { E2E_TELEMETRY_DISABLED: process.env.E2E_TELEMETRY_DISABLED ?? "1" };
const suites = ["e2e.config.ts", "e2e.agent.config.ts"].map((config) =>
  run("npx", ["e2e", "run", "--config", config, ...process.argv.slice(2)], env),
);
const result = { status: suites.find((suite) => suite.status !== 0)?.status ?? 0 };

// Fixture repos the tests registered as projects (tests/support/project.ts).
const tmp = path.join(repo, "test-tmp");
try {
  for (const name of readdirSync(tmp)) {
    if (name.startsWith("e2e-proj-"))
      rmSync(path.join(tmp, name), { recursive: true, force: true });
  }
} catch {
  /* no test-tmp yet */
}
process.exit(result.status ?? 1);
