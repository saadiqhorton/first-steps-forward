// Renaming the app must not move its data or its install: users would lose saved servers
// and pairing, and updates would land beside the old install instead of replacing it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { userDataDir } from "../main/user-data.ts";

const DESKTOP = path.resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(path.join(DESKTOP, f), "utf8");
const appData = path.resolve("/app-data");

test("userData stays appData/ADE Desktop, whatever productName is", () => {
  assert.equal(userDataDir(appData, {}), path.join(appData, "ADE Desktop"));
  assert.equal(
    userDataDir(appData, { ADE_DESKTOP_USER_DATA: "" }),
    path.join(appData, "ADE Desktop"),
  );
});

test("ADE_DESKTOP_USER_DATA still picks another userData folder", () => {
  assert.equal(
    userDataDir(appData, { ADE_DESKTOP_USER_DATA: "/tmp/x/../side" }),
    path.resolve("/tmp/side"),
  );
});

test("the main process sets userData from userDataDir before anything reads it", () => {
  const main = read("main/index.ts");
  const set = main.indexOf(
    'app.setPath("userData", userDataDir(app.getPath("appData"), process.env));',
  );
  assert.ok(set > 0, "index.ts pins userData");
  const firstRead = main.indexOf('app.getPath("userData")');
  assert.ok(firstRead === -1 || firstRead > set, "userData is pinned before its first read");
});

test("the exe, .app and install folder stay ADE Desktop; Linux keeps ade-desktop", () => {
  const yml = read("electron-builder.yml");
  assert.match(yml, /^executableName: ADE Desktop$/m);
  const linux = /^linux:\n([\s\S]*?)^\S/m.exec(yml)?.[1] ?? "";
  assert.match(linux, /^ {2}executableName: ade-desktop$/m);
});
