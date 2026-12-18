// `npm run bugbash`: fans out one `e2e explore` per charter in scripts/bugbash-charters.txt,
// three at a time, each against its own app on a free port with a throwaway HOME and its own
// fixture repo. Needs OLLAMA_API_KEY in the environment or in a gitignored .env.e2e (never printed here).
// Output goes to .e2e/bugbash/<slug>/ (report.json, summary.md) and <slug>.log. Triage and
// repro tests follow `npx e2e guide bug-bash`, steps 4 to 7.
import { mkdirSync, readFileSync, rmSync, createWriteStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnCommand } from "../src/local/spawn.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const out = path.join(repo, ".e2e", "bugbash");
const CONCURRENCY = Number(process.env.BUGBASH_CONCURRENCY ?? 3);
const only = process.argv.slice(2);

// A gitignored .env.e2e at the repo root may hold OLLAMA_API_KEY. Node loads it without printing
// it, and a variable already set in the shell wins over the file.
try {
  process.loadEnvFile(path.join(repo, ".env.e2e"));
} catch {
  /* no .env.e2e */
}

if (!process.env.OLLAMA_API_KEY) {
  console.error(
    "bugbash: set OLLAMA_API_KEY in your shell or in a gitignored .env.e2e at the repo root.",
  );
  process.exit(2);
}

const { createFixtureRepo } = await import("../tests/support/project.ts");

const charters = readFileSync(path.join(repo, "scripts", "bugbash-charters.txt"), "utf8")
  .split("\n")
  .filter((line) => line.trim() && !line.startsWith("#"))
  .map((line) => {
    const [slug, agent, ...rest] = line.split("|");
    return { slug, agent, text: rest.join("|") };
  })
  .filter((c) => only.length === 0 || only.includes(c.slug));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const runCharter = ({ slug, agent, text }) =>
  new Promise((resolve) => {
    const fixture = createFixtureRepo(`bb-proj-${slug}-`);
    const log = createWriteStream(path.join(out, `${slug}.log`));
    let settled = false;
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      rmSync(fixture.dir, { recursive: true, force: true });
      if (error) {
        log.end(`${slug}: spawn failed: ${error.message}\n`);
        console.error(`${slug}: spawn failed: ${error.message}`);
        resolve(2);
        return;
      }
      const exitCode = Number.isInteger(code) ? code : 1;
      console.log(
        `${slug}: exit ${exitCode} (1 = issues reported, 2/3 = setup problem), see .e2e/bugbash/${slug}.log`,
      );
      resolve(exitCode);
    };
    const child = spawnCommand(
      "npx",
      [
        "e2e",
        "explore",
        text.replaceAll("{REPO}", fixture.dir),
        "--config",
        "e2e.bugbash.config.ts",
        "--target",
        "web",
        "--agent",
        agent,
        "--output",
        path.join(".e2e", "bugbash", slug),
        "--max-steps",
        "15",
        "--timeout",
        "900000",
        "--reporter",
        "list,markdown",
      ],
      {
        cwd: repo,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, E2E_TELEMETRY_DISABLED: process.env.E2E_TELEMETRY_DISABLED ?? "1" },
      },
    );
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    child.once("error", (error) => finish(null, error));
    child.once("close", (code) => finish(code));
  });

const queue = [...charters];
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length) await runCharter(queue.shift());
  }),
);
console.log(
  "bugbash: done. Read each log's Findings section, then triage and verify (guide bug-bash, steps 4 to 6).",
);
