// Writes a fake `fsf` (or `npx`) command into a bin folder. It takes `--port N` like the
// real one and serves the FSF fixture there, so "Start FSF" is tested without FSF, without
// npm and never on port 3100. FAKE_FSF_FAIL=1 makes it print to stderr and exit 3.
// FAKE_FSF_LATER=text prints that line 600 ms after it is ready.
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const FIXTURE = pathToFileURL(path.join(import.meta.dirname, "fsf-fixture.ts")).href;

export function fakeFsfSource(name = "fsf"): string {
  return `#!/usr/bin/env node
(async () => {
  const args = process.argv.slice(2);
  const port = Number(args[args.indexOf("--port") + 1]);
  console.log(${JSON.stringify(name)} + " " + args.join(" "));
  if (process.env.FAKE_FSF_FAIL === "1") {
    console.error("boom: the fake FSF could not start");
    process.exit(3);
  }
  const { startFixture } = await import(${JSON.stringify(FIXTURE)});
  await startFixture({ name: "This computer (fake fsf)", port });
  console.log("fsf: ready on http://localhost:" + port);
  // FAKE_FSF_LATER=text: written again later, once FSF is already running (the live Output tail).
  if (process.env.FAKE_FSF_LATER) setTimeout(() => console.log(process.env.FAKE_FSF_LATER), 600);
  setInterval(() => {}, 1 << 30);
})();
`;
}

/** A bin folder with a `node` link (so an isolated PATH still runs the script) and the fake. */
export function writeFakeBin(dir: string, names: string[] = ["fsf"]): string {
  mkdirSync(dir, { recursive: true });
  try {
    symlinkSync(process.execPath, path.join(dir, "node"));
  } catch {
    /* exists */
  }
  for (const name of names) {
    const file = path.join(dir, name);
    writeFileSync(file, fakeFsfSource(name));
    chmodSync(file, 0o755);
  }
  return dir;
}
