// Stop on "This computer" for an ADE this app did not start, and "Update ADE" for an npx one.
// A real ADE (real-ade.ts, loopback, ephemeral port, never 3100) is asked to stop through
// POST /api/shutdown; an "old" ADE without that route is a real child process stopped through
// its verified pid; a lookalike under another script name is refused. The npx update runs a
// fake `npx` on an isolated PATH (no network): the second start has @latest, so it answers 0.1.21.
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deadPort } from "../test/fixtures/ade-fixture.ts";
import { binDir, launch, serverPage, tmpRoot, writeScript, type Launched } from "./helpers.ts";
import { startRealAde, type RealAde } from "./real-ade.ts";

let ade: RealAde | null = null;
let l: Launched | null = null;
let child: ChildProcess | null = null;
test.afterEach(async () => {
  await l?.close();
  await ade?.stop();
  if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  l = ade = child = null;
});

const answers = (origin: string) =>
  fetch(`${origin}/api/hello`, { signal: AbortSignal.timeout(1500) }).then(
    () => true,
    () => false,
  );

async function stopFromCard(l: Launched) {
  const row = l.shell.locator('[data-srv="local"]');
  await expect(row).toContainText("Already running", { timeout: 20_000 });
  await row.getByRole("button", { name: "Stop" }).click();
  const dialog = l.shell.getByRole("alertdialog", { name: "Stop ADE on this computer?" });
  await expect(dialog).toContainText("Agents that are working will stop.");
  await dialog.getByRole("button", { name: "Stop ADE" }).click();
  return row;
}

/** A real child process: `node <script> <port>`, ready once it prints "listening". */
async function spawnServer(script: string, port: number): Promise<ChildProcess> {
  const p = spawn(process.execPath, [script, String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    p.stdout?.on("data", (d: Buffer) => d.toString().includes("listening") && resolve());
    p.once("exit", (code) => reject(new Error(`${path.basename(script)} exited ${code}`)));
  });
  return p;
}

const exited = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;

test("an ADE started elsewhere: Stop asks first, ADE stops itself, the card offers Start ADE", async () => {
  ade = await startRealAde({ password: null, host: "127.0.0.1" });
  l = await launch({ localPort: ade.port });
  const row = await stopFromCard(l);
  await expect(row).toContainText("Not running", { timeout: 20_000 });
  await expect(row.getByRole("button", { name: "Start ADE" })).toBeVisible();
  expect(await answers(ade.origin)).toBe(false);
  expect(ade.log()).not.toContain("Error");
});

test("an older ADE without the stop route: its verified process is stopped", async () => {
  const port = await deadPort();
  child = await spawnServer(path.join(import.meta.dirname, "fixtures/old-ade/scripts/start-local.mjs"), port);
  l = await launch({ localPort: port });
  const row = await stopFromCard(l);
  await expect(row).toContainText("Not running", { timeout: 20_000 });
  await expect.poll(() => exited(child!)).toBe(true);
  expect(child.signalCode ?? "exited").toBe(process.platform === "win32" ? "exited" : "SIGTERM");
});

test("something else answering like ADE is not stopped, and the card says what it is", async () => {
  test.skip(process.platform === "win32", "the lookup is POSIX here; Windows parsing is unit-tested");
  const port = await deadPort();
  child = await spawnServer(path.join(import.meta.dirname, "fixtures/old-ade/not-ade.mjs"), port);
  l = await launch({ localPort: port });
  const row = await stopFromCard(l);
  await expect(row.locator('[data-role="local-error"]')).toContainText("isn't ADE", { timeout: 20_000 });
  await expect(row.locator('[data-role="local-error"]')).toContainText("not-ade.mjs");
  expect(exited(child)).toBe(false);
  expect(await answers(`http://127.0.0.1:${port}`)).toBe(true);
  await expect(row).toContainText("Running");
});

test("Update ADE on This computer for an npx ADE restarts it with npx @latest, then Updated to 0.1.21", async () => {
  const root = tmpRoot();
  const bin = binDir(root);
  const log = path.join(root, "npx.log");
  const fixture = pathToFileURL(path.join(import.meta.dirname, "../test/fixtures/ade-fixture.ts")).href;
  // Like npx with a cache: without @latest it would start the old copy again.
  writeScript(
    bin,
    "npx",
    `(async () => {
  const fs = process.getBuiltinModule("node:fs");
  const args = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
  const starts = fs.readFileSync(${JSON.stringify(log)}, "utf8").trim().split("\\n").length;
  const version = starts > 1 && args.includes("@dezignerdrugz/ade@latest") ? "0.1.21" : "0.1.20";
  const port = Number(args[args.indexOf("--port") + 1]);
  const { startFixture } = await import(${JSON.stringify(fixture)});
  await startFixture({ name: "This computer (npx)", port, hello: { version }, update: { npx: true, version, latest: "0.1.21" } });
  setInterval(() => {}, 1 << 30);
})();
`,
  );
  l = await launch({ pathFirst: [bin], isolatedPath: true });
  const { shell, app } = l;
  const row = shell.locator('[data-srv="local"]');
  await row.getByRole("button", { name: "Start ADE" }).click();
  await row.getByRole("button", { name: "Run with npx…" }).click();
  await shell.getByRole("alertdialog").getByRole("button", { name: "Run with npx" }).click();
  await expect(row).toContainText("Running", { timeout: 20_000 });
  await row.getByRole("button", { name: "Connect" }).click();
  await serverPage(app, `http://127.0.0.1:${l.localPort}`);
  await shell.getByRole("button", { name: "About and updates" }).click();
  const panel = shell.locator("[data-role=about]");
  await panel.locator("[data-role=server-update-start]").click({ timeout: 20_000 });
  await expect(panel.locator("[data-role=server-update-status]")).toHaveText("Updated to 0.1.21", { timeout: 30_000 });
  expect(existsSync(log)).toBe(true);
  const starts = readFileSync(log, "utf8").trim().split("\n");
  expect(starts).toEqual([`-y @dezignerdrugz/ade@latest --port ${l.localPort}`, `-y @dezignerdrugz/ade@latest --port ${l.localPort}`]);
});
