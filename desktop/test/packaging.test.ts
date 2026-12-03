// Guards the repo rule that nothing lands in ~/.cache: every dist script goes through
// scripts/run.mjs, which sets the cache env vars, and electron-builder.yml pins its own.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const DESKTOP = path.resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(path.join(DESKTOP, f), "utf8");

test("every dist script runs electron-builder through scripts/run.mjs", () => {
  const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
  for (const name of ["dist:linux", "dist:win", "dist:mac"]) {
    const cmd = scripts[name] ?? "";
    assert.match(cmd, /node scripts\/run\.mjs --test-tmp electron-builder /, name);
    assert.match(cmd, /--publish never/, `${name} must never publish`);
    assert.doesNotMatch(cmd.replace(/node scripts\/run\.mjs --test-tmp electron-builder/g, ""), /electron-builder/, name);
  }
});

test("run.mjs points every download cache inside desktop/.cache", () => {
  const run = read("scripts/run.mjs");
  for (const v of ["electron_config_cache", "ELECTRON_CACHE", "ELECTRON_BUILDER_CACHE"])
    assert.match(run, new RegExp(`${v}: path\\.join\\(CACHE,`), v);
});

test("electron-builder.yml caches Electron in .cache and outputs to release/", () => {
  const yml = read("electron-builder.yml");
  assert.match(yml, /electronDownload:\n {2}cache: \.cache\/electron/);
  assert.match(yml, /output: release/);
});

test("dictation: macOS asks for the microphone with a reason, and the native speech engine is unpacked from the asar", () => {
  const yml = read("electron-builder.yml");
  assert.match(yml, /NSMicrophoneUsageDescription: .{20,}/);
  assert.match(yml, /entitlements: build\/entitlements\.mac\.plist/);
  assert.match(yml, /entitlementsInherit: build\/entitlements\.mac\.plist/);
  assert.match(yml, /asarUnpack:\n {2}- node_modules\/sherpa-onnx-\*\/\*\*/);
  const plist = read("build/entitlements.mac.plist");
  assert.match(plist, /com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/);
  assert.doesNotMatch(plist, /device\.camera/, "no camera entitlement");
  const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
  assert.match(pkg.dependencies["sherpa-onnx-node"] ?? "", /^\d+\.\d+\.\d+$/, "pinned exactly");
});
