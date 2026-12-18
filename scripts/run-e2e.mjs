// `npm run test:e2e [-- <e2e run args>]`: builds, then runs the e2e suite (e2e.config.ts)
// against the production build on a free port with a throwaway HOME (scripts/e2e-server.mjs).
// Never touches ~/.fsf or port 3100. Argument arrays only, no shell.
import path from "node:path";
import { readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnCommand } from "../src/local/spawn.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));

export function childExitCode(code) {
  return Number.isInteger(code) && code >= 0 ? code : 1;
}

export function suiteExitCode(statuses) {
  const failed = statuses.find((status) => status !== 0);
  return failed === undefined ? 0 : childExitCode(failed);
}

export function run(command, args, env = {}, spawn = spawnCommand) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      resolve(status);
    };
    let child;
    try {
      child = spawn(command, args, {
        cwd: repo,
        stdio: "inherit",
        env: { ...process.env, ...env },
        shell: false,
      });
    } catch {
      finish(1);
      return;
    }
    child.once("error", () => finish(1));
    child.once("close", (code) => finish(childExitCode(code)));
  });
}

async function main() {
  const build = await run("npm", ["run", "build"]);
  if (build !== 0) {
    process.exitCode = childExitCode(build);
    return;
  }

  // Anonymous usage telemetry from the runner is off; set E2E_TELEMETRY_DISABLED=0 to allow it.
  // Two suites: the pristine profile, then tests/agent/ against a server with a fake agent.
  const env = { E2E_TELEMETRY_DISABLED: process.env.E2E_TELEMETRY_DISABLED ?? "1" };
  const suites = [];
  for (const config of ["e2e.config.ts", "e2e.agent.config.ts"])
    suites.push(
      await run("npx", ["e2e", "run", "--config", config, ...process.argv.slice(2)], env),
    );
  const result = suiteExitCode(suites);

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
  process.exitCode = result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main();
