import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveConfig } from "vite";

const configFile = path.resolve("vite.config.ts");
const home = mkdtempSync(path.join(os.tmpdir(), "ade-vite-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
test.after(() => rmSync(home, { recursive: true, force: true }));

test("development servers on separate ports use separate dependency caches", async () => {
  const first = await resolveConfig(
    { configFile, server: { port: 3100 }, logLevel: "silent" },
    "serve",
  );
  const second = await resolveConfig(
    { configFile, server: { port: 3212 }, logLevel: "silent" },
    "serve",
  );
  assert.notEqual(first.cacheDir, second.cacheDir);
  assert.equal(first.server.host, "127.0.0.1");
  assert.ok(first.plugins.some(({ name }) => name === "ade-loopback-local-api"));
  assert.equal(path.basename(first.cacheDir), "ade-3100");
  assert.equal(path.basename(second.cacheDir), "ade-3212");
  assert.ok(first.server.watch.ignored.includes("**/.output/**"));
  assert.ok(first.server.watch.ignored.includes("**/.pack/**"));
});

test("local Vite refuses network binds before mounting ADE's API", async () => {
  for (const [options, isPreview] of [
    [{ server: { host: true } }, false],
    [{ preview: { host: "0.0.0.0" } }, true],
  ]) {
    await assert.rejects(
      resolveConfig(
        { configFile, logLevel: "silent", ...options },
        "serve",
        undefined,
        undefined,
        isPreview,
      ),
      /Vite servers listen on loopback only/,
    );
  }
});

test("Lovable's network-facing design sandbox never mounts ADE's local API", async (t) => {
  const original = process.env.LOVABLE_SANDBOX;
  process.env.LOVABLE_SANDBOX = "1";
  t.after(() => {
    if (original === undefined) delete process.env.LOVABLE_SANDBOX;
    else process.env.LOVABLE_SANDBOX = original;
  });
  const config = await resolveConfig({ configFile, logLevel: "silent" }, "serve");
  assert.equal(config.server.host, "::");
  assert.ok(!config.plugins.some(({ name }) => name === "ade-loopback-local-api"));
});
