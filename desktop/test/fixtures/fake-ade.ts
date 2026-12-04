// Writes a fake `ade` (or `npx`) command into a bin folder. It takes `--port N` like the
// real one and serves the ADE fixture there, so "Start ADE" is tested without ADE, without
// npm and never on port 3100. FAKE_ADE_FAIL=1 makes it print to stderr and exit 3.
// FAKE_ADE_LATER=text prints that line 600 ms after it is ready.
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const FIXTURE = pathToFileURL(path.join(import.meta.dirname, "ade-fixture.ts")).href;

export function fakeAdeSource(name = "ade"): string {
  return `#!/usr/bin/env node
(async () => {
  const args = process.argv.slice(2);
  const port = Number(args[args.indexOf("--port") + 1]);
  console.log(${JSON.stringify(name)} + " " + args.join(" "));
  if (process.env.FAKE_ADE_FAIL === "1") {
    console.error("boom: the fake ADE could not start");
    process.exit(3);
  }
  const { startFixture } = await import(${JSON.stringify(FIXTURE)});
  await startFixture({ name: "This computer (fake ade)", port });
  console.log("ade: ready on http://localhost:" + port);
  // FAKE_ADE_LATER=text: written again later, once ADE is already running (the live Output tail).
  if (process.env.FAKE_ADE_LATER) setTimeout(() => console.log(process.env.FAKE_ADE_LATER), 600);
  setInterval(() => {}, 1 << 30);
})();
`;
}

/** A bin folder with a `node` link (so an isolated PATH still runs the script) and the fake. */
export function writeFakeBin(dir: string, names: string[] = ["ade"]): string {
  mkdirSync(dir, { recursive: true });
  try {
    symlinkSync(process.execPath, path.join(dir, "node"));
  } catch {
    /* exists */
  }
  for (const name of names) {
    const file = path.join(dir, name);
    writeFileSync(file, fakeAdeSource(name));
    chmodSync(file, 0o755);
  }
  return dir;
}
