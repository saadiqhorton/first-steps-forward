// The update state machine, driven by a scripted updater. No network anywhere.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import {
  CHECK_EVERY_MS,
  detectSupport,
  isPacmanInstall,
  FakeUpdater,
  feedOf,
  loadAutoUpdate,
  loadSettings,
  notesText,
  parseBundledSource,
  parseCodesign,
  parseOverride,
  prepareRelaunch,
  foreignFeedHost,
  saveAutoUpdate,
  saveConfirmedFeed,
  sourceLabel,
  Updater,
  type UpdateSource,
} from "../main/updater.ts";

const GITHUB: UpdateSource = { kind: "github", owner: "saadiqhorton", repo: "first-steps-forward" };

function make(opts: { enabled?: boolean; offer?: string | null; ok?: boolean; source?: UpdateSource; overrideFeed?: boolean; feedHost?: string; confirmedFeeds?: string[]; beforeInstall?: () => void } = {}) {
  const fake = new FakeUpdater(opts.offer === undefined ? "2.0.0" : opts.offer);
  const saved: boolean[] = [];
  const confirmed: string[] = [];
  let changes = 0;
  const ticks: { fn: () => void; ms: number; stopped: boolean }[] = [];
  const u = new Updater({
    updater: opts.ok === false ? null : fake,
    support: opts.ok === false ? { ok: false, reason: "nope" } : { ok: true },
    source: opts.source ?? GITHUB,
    ...(opts.overrideFeed ? { overrideFeed: true } : {}),
    ...(opts.feedHost ? { feedHost: opts.feedHost, confirmedFeeds: opts.confirmedFeeds ?? [], confirmFeed: (h: string) => void confirmed.push(h) } : {}),
    ...(opts.beforeInstall ? { beforeInstall: opts.beforeInstall } : {}),
    version: "1.0.0",
    enabled: opts.enabled ?? true,
    save: (e) => saved.push(e),
    onChange: () => changes++,
    every: (fn, ms) => {
      const t = { fn, ms, stopped: false };
      ticks.push(t);
      return () => void (t.stopped = true);
    },
    now: () => new Date("2026-12-03T10:00:00Z"),
  });
  return { fake, u, saved, confirmed, ticks, changes: () => changes };
}

test("automatic checks are on by default: start() looks once and schedules every 6 hours", async () => {
  const { fake, u, ticks } = make();
  await u.start();
  assert.deepEqual(fake.calls, ["check"]);
  assert.equal(u.state.status, "available");
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0]?.ms, CHECK_EVERY_MS);
  assert.equal(CHECK_EVERY_MS, 6 * 60 * 60 * 1000);
  ticks[0]?.fn();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fake.calls, ["check", "check"]);
});

test("switched off: start() and the timer never touch the updater, but Check now still works", async () => {
  const { fake, u, ticks } = make({ enabled: false });
  await u.start();
  assert.deepEqual(fake.calls, []);
  assert.equal(ticks.length, 0);
  assert.equal(u.state.enabled, false);
  await u.check();
  assert.deepEqual(fake.calls, ["check"]);
});

test("the updater is told never to download or install on its own", () => {
  const { fake } = make();
  assert.equal(fake.autoDownload, false);
  assert.equal(fake.autoInstallOnAppQuit, false);
});

test("an offer waits for the person; its release notes are plain text", async () => {
  const { fake, u } = make();
  fake.notes = "<h2>Fixes</h2><ul><li>One &amp; two</li></ul><script>x()</script>";
  await u.start();
  assert.equal(u.state.status, "available");
  assert.equal(u.state.available, "2.0.0");
  assert.equal(u.state.notes, "Fixes\n- One & two\nx()");
  assert.equal(u.state.lastChecked, "2026-12-03T10:00:00.000Z");
  assert.deepEqual(fake.calls, ["check"], "nothing downloaded");
});

test("full path: check, download with progress, ready, restart", async () => {
  const { fake, u } = make();
  await u.start();
  const seen: string[] = [];
  fake.on("download-progress", () => seen.push(`${u.state.status}:${u.state.progress}`));
  await u.download();
  assert.deepEqual(seen, ["downloading:50"]);
  assert.equal(u.state.status, "ready");
  assert.equal(u.state.progress, 100);
  u.install();
  assert.deepEqual(fake.calls, ["check", "download", "install"]);
});

test("up to date", async () => {
  const { u } = make({ offer: null });
  await u.start();
  assert.equal(u.state.status, "uptodate");
  assert.equal(u.state.available, null);
});

test("download and install are refused out of order", async () => {
  const { fake, u } = make({ enabled: false });
  await u.download();
  u.install();
  assert.deepEqual(fake.calls, []);
  await u.check();
  u.install();
  assert.deepEqual(fake.calls, ["check"]);
});

test("a ready update is not re-checked away by a scheduled check", async () => {
  const { fake, u, ticks } = make();
  await u.start();
  await u.download();
  ticks[0]?.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(u.state.status, "ready");
  assert.deepEqual(fake.calls, ["check", "download"]);
});

test("a failed check shows the real error and can be retried", async () => {
  const { fake, u } = make();
  fake.failWith = new Error("404 from GitHub");
  await u.start();
  assert.equal(u.state.status, "error");
  assert.equal(u.state.error, "404 from GitHub");
  fake.failWith = null;
  await u.check();
  assert.equal(u.state.status, "available");
  assert.equal(u.state.error, null);
});

test("a failed download returns to an error, not a fake success", async () => {
  const { fake, u } = make();
  await u.start();
  fake.failWith = new Error("disk full");
  await u.download();
  assert.equal(u.state.status, "error");
  assert.equal(u.state.error, "disk full");
});

test("switching it off saves the choice and stops the schedule; switching on checks", async () => {
  const { fake, u, saved, ticks } = make();
  await u.start();
  await u.setEnabled(false);
  assert.deepEqual(saved, [false]);
  assert.equal(u.state.enabled, false);
  assert.equal(ticks[0]?.stopped, true);
  await u.setEnabled(true);
  assert.deepEqual(saved, [false, true]);
  assert.deepEqual(fake.calls, ["check", "check"]);
  assert.equal(ticks.length, 2);
});

test("no update source: says so, never calls the updater", async () => {
  const { fake, u, ticks } = make({ source: { kind: "none" } });
  await u.start();
  await u.check();
  assert.equal(u.state.status, "no-source");
  assert.equal(u.state.source, null);
  assert.deepEqual(fake.calls, []);
  assert.equal(ticks.length, 0);
});

test("an install that can't update ignores checks and says why; the setting still saves", async () => {
  const { u, saved } = make({ ok: false });
  assert.equal(u.state.supported, false);
  assert.equal(u.state.reason, "nope");
  await u.start();
  await u.check();
  assert.equal(u.state.status, "idle");
  await u.setEnabled(false);
  assert.deepEqual(saved, [false]);
});

test("an override feed is handed to electron-updater; the bundled one is left alone", () => {
  const generic: UpdateSource = { kind: "generic", url: "https://updates.example.test/ade/" };
  const a = make({ source: generic, overrideFeed: true });
  assert.deepEqual(a.fake.feed, { provider: "generic", url: "https://updates.example.test/ade/" });
  const b = make({ source: GITHUB });
  assert.equal(b.fake.feed, null);
  assert.equal(feedOf({ kind: "none" }), null);
});

test("detectSupport: AppImage, Windows and signed macOS update; pacman, unsigned macOS and dev say how to update", () => {
  const d = (e: Partial<Parameters<typeof detectSupport>[0]> & { platform: string }) => detectSupport({ isPackaged: true, appImage: undefined, ...e });
  assert.equal(d({ platform: "linux", appImage: "/x/FSF-Desktop.AppImage" }).ok, true);
  assert.equal(d({ platform: "win32" }).ok, true);
  assert.equal(d({ platform: "darwin", macSigned: true }).ok, true);
  const pacman = d({ platform: "linux", hasPacman: true });
  assert.deepEqual(pacman, { ok: false, reason: "Installed with pacman: update with Omarchy's Update (or `yay -Syu`)." });
  const unsigned = d({ platform: "darwin", macSigned: false });
  assert.ok(!unsigned.ok && /isn't signed/.test(unsigned.reason));
  const dev = d({ platform: "linux", isPackaged: false, appImage: "/x/FSF-Desktop.AppImage" });
  assert.ok(!dev.ok && /git pull/.test(dev.reason));
});

test("codesign output: only a real identity counts as signed", () => {
  assert.equal(parseCodesign("FSF Desktop.app: code object is not signed at all"), false);
  assert.equal(parseCodesign("Identifier=dev.fsf.desktop\nSignature=adhoc\nTeamIdentifier=not set"), false);
  assert.equal(parseCodesign("Identifier=dev.fsf.desktop\nAuthority=Developer ID Application: X (ABC)\nTeamIdentifier=ABC"), true);
});

test("update source: https feeds and github:owner/repo; plain http only when allowed; junk is no source", () => {
  assert.deepEqual(parseOverride("https://updates.example.test/ade"), { kind: "generic", url: "https://updates.example.test/ade" });
  assert.equal(parseOverride("http://updates.example.test/ade"), null);
  assert.deepEqual(parseOverride("http://127.0.0.1:9/x", true), { kind: "generic", url: "http://127.0.0.1:9/x" });
  assert.deepEqual(parseOverride("github:saadiqhorton/first-steps-forward"), GITHUB);
  for (const bad of ["", "ftp://x/y", "github:a", "github:a/b/c", "not a url", "file:///etc/passwd", "javascript:alert(1)"]) assert.equal(parseOverride(bad), null, bad);
});

test("the bundled app-update.yml: GitHub and generic feeds; a template placeholder is no source", () => {
  assert.deepEqual(parseBundledSource("provider: github\nowner: saadiqhorton\nrepo: first-steps-forward\nreleaseType: release\n"), GITHUB);
  assert.deepEqual(parseBundledSource("provider: generic\nurl: 'https://updates.example.test/ade'\n"), { kind: "generic", url: "https://updates.example.test/ade" });
  assert.deepEqual(parseBundledSource("provider: generic\nurl: https://updates.example.invalid/ade\n"), { kind: "none" });
  assert.deepEqual(parseBundledSource("provider: s3\nbucket: x\n"), { kind: "none" });
  assert.equal(sourceLabel(GITHUB), "GitHub Releases, saadiqhorton/first-steps-forward");
  assert.equal(sourceLabel({ kind: "generic", url: "https://updates.example.test/ade" }), "updates.example.test");
});

test("release notes: arrays per version, HTML stripped, capped", () => {
  assert.equal(notesText(null), null);
  assert.equal(notesText("  "), null);
  assert.equal(notesText([{ version: "1.1.0", note: "<p>Hi</p>" }, { version: "1.0.5", note: "Old" }]), "1.1.0\nHi\n\n1.0.5\nOld");
  assert.equal(notesText("x".repeat(9000))?.length, 4000);
});

test("the settings file: missing or garbage means on, off round-trips, and the source override is kept", () => {
  const dir = mkdtempSync(path.join(process.env["ADE_DESKTOP_TEST_TMP"] ?? process.cwd(), "u"));
  try {
    assert.equal(loadAutoUpdate(dir), true);
    writeFileSync(path.join(dir, "settings.json"), "{nope");
    assert.equal(loadAutoUpdate(dir), true);
    writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ updateSource: "https://updates.example.test/ade" }));
    saveAutoUpdate(dir, false);
    assert.equal(loadAutoUpdate(dir), false);
    assert.equal(loadSettings(dir).updateSource, "https://updates.example.test/ade");
    assert.equal(JSON.parse(readFileSync(path.join(dir, "settings.json"), "utf8")).autoUpdate, false);
    saveAutoUpdate(dir, true);
    assert.equal(loadAutoUpdate(dir), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a feed that isn't the built-in one is never contacted until its host is confirmed, once", async () => {
  const generic: UpdateSource = { kind: "generic", url: "https://updates.example.test/ade/" };
  const a = make({ source: generic, overrideFeed: true, feedHost: foreignFeedHost(generic, true) as string });
  await a.u.start();
  await a.u.check();
  assert.deepEqual(a.fake.calls, []);
  assert.equal(a.u.state.status, "confirm");
  assert.equal(a.u.state.feedHost, "updates.example.test");
  assert.equal(a.ticks.length, 0);
  await a.u.confirmSource("other.example.test");
  assert.deepEqual(a.fake.calls, [], "a different host confirms nothing");
  await a.u.confirmSource("updates.example.test");
  assert.deepEqual(a.confirmed, ["updates.example.test"]);
  assert.deepEqual(a.fake.calls, ["check"]);
  assert.equal(a.u.state.status, "available");
  await a.u.download();
  assert.deepEqual(a.fake.calls, ["check", "download"]);
  // Already confirmed on an earlier run: checks straight away.
  const b = make({ source: generic, overrideFeed: true, feedHost: "updates.example.test", confirmedFeeds: ["updates.example.test"] });
  await b.u.start();
  assert.deepEqual(b.fake.calls, ["check"]);
});

test("download is refused while the feed is unconfirmed; a github override is confirmed too; the built-in feed is not", async () => {
  assert.equal(foreignFeedHost(GITHUB, false), null);
  assert.equal(foreignFeedHost(GITHUB, true), "github.com/saadiqhorton/first-steps-forward");
  assert.equal(foreignFeedHost({ kind: "generic", url: "https://u.example.test:8443/x" }, true), "u.example.test:8443");
  assert.equal(foreignFeedHost({ kind: "none" }, true), null);
  const a = make({ source: GITHUB, overrideFeed: true, feedHost: "github.com/saadiqhorton/first-steps-forward" });
  await a.u.download();
  assert.deepEqual(a.fake.calls, []);
});

test("confirmed feed hosts are saved beside the other settings and survive toggling auto-update", () => {
  const dir = mkdtempSync(path.join(process.env["ADE_DESKTOP_TEST_TMP"] ?? process.cwd(), "u"));
  try {
    saveConfirmedFeed(dir, "updates.example.test");
    saveConfirmedFeed(dir, "updates.example.test");
    saveAutoUpdate(dir, false);
    assert.deepEqual(loadSettings(dir).confirmedFeeds, ["updates.example.test"]);
    assert.equal(loadAutoUpdate(dir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isPacmanInstall: the AUR package's marker file or /opt/fsf-desktop, nothing else", () => {
  const dir = mkdtempSync(path.join(process.env["ADE_DESKTOP_TEST_TMP"] ?? tmpdir(), "pk-"));
  try {
    assert.equal(isPacmanInstall(dir, "/home/x/FSF-Desktop.AppImage"), false);
    assert.equal(isPacmanInstall(undefined, "/home/x/fsf-desktop"), false);
    writeFileSync(path.join(dir, "package-type"), "pacman\n");
    assert.equal(isPacmanInstall(dir, "/home/x/fsf-desktop"), true);
    assert.equal(isPacmanInstall(undefined, "/opt/fsf-desktop/fsf-desktop"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("restart to update prepares the relaunch first, and only when an update is ready", async () => {
  const order: string[] = [];
  const { fake, u } = make({ beforeInstall: () => void order.push(`prepare:${fake.calls.length}`) });
  u.install();
  assert.deepEqual(order, [], "nothing ready yet");
  await u.start();
  await u.download();
  u.install();
  assert.deepEqual(order, ["prepare:2"], "before quitAndInstall");
  assert.deepEqual(fake.calls, ["check", "download", "install"]);
});

test("prepareRelaunch: an AppImage run with --appimage-extract-and-run relaunches the same way; nothing else changes", () => {
  const extracted = "/tmp/appimage_extracted_a090d390deac9092df93a9fbe051ed72/fsf-desktop";
  for (const [execPath, platform, want] of [
    [extracted, "linux", "1"],
    ["/tmp/.mount_FSF-DesXyZ12/fsf-desktop", "linux", undefined],
    ["/opt/fsf-desktop/fsf-desktop", "linux", undefined],
    [extracted, "win32", undefined],
  ] as const) {
    const env: NodeJS.ProcessEnv = {};
    prepareRelaunch(env, execPath, platform);
    assert.equal(env["APPIMAGE_EXTRACT_AND_RUN"], want, `${platform} ${execPath}`);
  }
});
