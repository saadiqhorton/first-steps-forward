// Guards the repo rule that nothing lands in ~/.cache: every dist script goes through
// scripts/run.mjs, which sets the cache env vars, and electron-builder.yml pins its own.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isPacmanInstall } from "../main/updater.ts";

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

test("Linux targets: AppImage first (it feeds latest-linux.yml), a tarball for the AUR package, never pacman", () => {
  const yml = read("electron-builder.yml");
  const linux = /^linux:\n([\s\S]*?)^\S/m.exec(yml)?.[1] ?? "";
  const targets = [...linux.matchAll(/^ {4}- target: (\S+)/gm)].map((m) => m[1]);
  assert.equal(targets[0], "AppImage");
  assert.ok(targets.includes("tar.gz"));
  assert.ok(!targets.includes("pacman"), "the pacman target rewrites latest-linux.yml and needs libxcrypt-compat");
  assert.doesNotMatch(yml, /^pacman:/m);
});

test("the AUR package reads the tarball electron-builder names, and marks itself as a pacman install", () => {
  const pkgbuild = readFileSync(path.join(DESKTOP, "..", "packaging/aur/fsf-desktop-bin/PKGBUILD"), "utf8");
  assert.match(pkgbuild, /FSF-Desktop-\$pkgver-linux-x64\.tar\.gz/);
  assert.match(pkgbuild, /package-type/);
  assert.doesNotMatch(pkgbuild.split("sha256sums")[1]?.split("\n")[0] ?? "", /SKIP/, "the payload has a real checksum");
});

// The installers, the AUR package and the updater must agree on the FSF names: a mismatch means
// the updater looks for files nobody publishes, or an install under /opt is never recognised.
test("every installer is named FSF-Desktop-*, and the updater knows the /opt/fsf-desktop install", () => {
  const yml = read("electron-builder.yml");
  const names = [...yml.matchAll(/^\s*artifactName: (\S+)$/gm)].map((m) => m[1] ?? "");
  assert.ok(names.length >= 4, `every target has an artifactName, got ${names.length}`);
  for (const name of names) assert.match(name, /^FSF-Desktop-(Setup-)?\$\{version\}-/, name);
  assert.equal(isPacmanInstall(undefined, "/opt/fsf-desktop/fsf-desktop"), true, "the AUR package's install path");
  assert.equal(isPacmanInstall(undefined, "/opt/ade-desktop/ade-desktop"), false, "the old path names nothing now");
});

test("FSF Desktop has FSF's version: a release that skips the desktop bump ships an app that never sees an update", () => {
  const root = JSON.parse(readFileSync(path.join(DESKTOP, "..", "package.json"), "utf8")) as { version: string };
  const pkg = JSON.parse(read("package.json")) as { version: string };
  const lock = JSON.parse(read("package-lock.json")) as { version: string; packages: Record<string, { version?: string }> };
  assert.equal(pkg.version, root.version, "bump desktop/package.json with the root (docs/RELEASING.md)");
  assert.equal(lock.version, root.version, "and desktop/package-lock.json");
  assert.equal(lock.packages[""]?.version, root.version, "and the lock's root entry");
});

test("the release workflow builds with the dist scripts (which never publish) and attaches every installer and latest*.yml", () => {
  const wf = readFileSync(path.join(DESKTOP, "..", ".github/workflows/desktop-release.yml"), "utf8");
  const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
  for (const name of ["dist:linux", "dist:win"]) {
    assert.match(wf, new RegExp(`script: ${name}\\b`), `${name} is built`);
    assert.match(scripts[name] ?? "", /--publish never/, `${name} leaves publishing to the workflow`);
  }
  assert.match(wf, /desktop\/release\/FSF-Desktop-\*/);
  assert.match(wf, /desktop\/release\/latest\*\.yml/, "the updater needs latest*.yml beside the installers");
  assert.match(wf, /contents: write/);
  assert.match(wf, /"v\$version" != "\$TAG"/, "a tag that doesn't match desktop/package.json fails the build");
});

test("downloaded build tools in .cache load as CommonJS (the Windows icon converter crashed as ESM)", () => {
  execFileSync(process.execPath, [path.join(DESKTOP, "scripts/run.mjs"), process.execPath, "-e", ""], { stdio: "ignore" });
  const marker = JSON.parse(readFileSync(path.join(DESKTOP, ".cache/package.json"), "utf8")) as { type?: string };
  assert.equal(marker.type, "commonjs");
});
