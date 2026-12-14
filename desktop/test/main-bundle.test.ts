// The desktop build bundles shared ADE modules (src/local/spawn.mjs) next to desktop's own
// cross-spawn, which has no default export. A default import there fails when Electron loads
// the main bundle. This builds that bundle into a scratch folder and links it against
// desktop/node_modules, so the check needs no display and no Electron.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const DESKTOP = path.resolve(import.meta.dirname, "..");
const REPO = path.dirname(DESKTOP);

test("the desktop main bundle loads with the desktop's own cross-spawn", async () => {
  const tmpRoot = path.join(REPO, "test-tmp");
  mkdirSync(tmpRoot, { recursive: true });
  const out = mkdtempSync(path.join(tmpRoot, "main-bundle-"));
  try {
    const build = spawnSync(
      process.execPath,
      [
        path.join(DESKTOP, "node_modules/rolldown/bin/cli.mjs"),
        "main/index.ts",
        "--platform",
        "node",
        "--format",
        "esm",
        "--external",
        "electron",
        "--external",
        "cross-spawn",
        "--dir",
        out,
      ],
      { cwd: DESKTOP, encoding: "utf8" },
    );
    assert.equal(build.status, 0, build.stderr || build.stdout);
    // Resolve packages from desktop/node_modules, except electron: under plain Node it is only
    // the path of the binary, so a stub stands in for it. app.getPath returns a string because
    // main joins it into the userData path at load.
    const modules = path.join(out, "node_modules");
    mkdirSync(modules);
    for (const name of readdirSync(path.join(DESKTOP, "node_modules"))) {
      if (name === "electron") continue;
      symlinkSync(path.join(DESKTOP, "node_modules", name), path.join(modules, name), "junction");
    }
    mkdirSync(path.join(modules, "electron"));
    writeFileSync(
      path.join(modules, "electron", "package.json"),
      JSON.stringify({ name: "electron", type: "module", main: "index.js" }),
    );
    const names = [
      "BrowserWindow",
      "Menu",
      "WebContentsView",
      "app",
      "ipcMain",
      "net",
      "protocol",
      "safeStorage",
      "session",
      "shell",
      "systemPreferences",
      "utilityProcess",
    ];
    writeFileSync(
      path.join(modules, "electron", "index.js"),
      `const stub = new Proxy(function () {}, { get: (_t, key) => (key === "getPath" ? () => "/stub-electron-path" : stub), apply: () => stub });\n${names.map((n) => `export const ${n} = stub;`).join("\n")}\nexport default stub;\n`,
    );
    const bundle = path.join(out, "index.js");
    await assert.doesNotReject(
      import(pathToFileURL(bundle).href),
      `the built main bundle does not load: ${
        readFileSync(bundle, "utf8")
          .split("\n")
          .find((l) => l.includes("cross-spawn")) ?? ""
      }`,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
