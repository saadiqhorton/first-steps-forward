// Desktop self-update state machine. It talks to an injected updater (electron-updater in the
// app, a fake in tests), so nothing here touches the network by itself. Checks happen at start
// and every 6 hours while the setting is on (it is on by default) and whenever the person
// presses "Check now"; downloading and restarting always need a click. Updates are for AppImage
// on Linux, NSIS on Windows and signed macOS builds; the pacman (AUR) package and a development
// build say how to update instead. Where updates come from is `publish` in
// electron-builder.yml (GitHub Releases), with a runtime override: see `parseOverride`.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { UpdateState } from "../shared/types.ts";

export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** The slice of electron-updater's AppUpdater that the state machine uses. */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: "checking-for-update", fn: () => void): unknown;
  on(event: "update-available", fn: (info: { version: string; releaseNotes?: unknown }) => void): unknown;
  on(event: "update-not-available", fn: () => void): unknown;
  on(event: "download-progress", fn: (progress: { percent: number }) => void): unknown;
  on(event: "update-downloaded", fn: (info: { version: string }) => void): unknown;
  on(event: "error", fn: (error: Error) => void): unknown;
  setFeedURL?(options: FeedOptions): void;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export type FeedOptions = { provider: "generic"; url: string } | { provider: "github"; owner: string; repo: string };

/* ---------------- where updates come from ---------------- */

export type UpdateSource = { kind: "none" } | { kind: "github"; owner: string; repo: string } | { kind: "generic"; url: string };

const SLUG = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * A runtime override: `https://host/path` (a generic feed: `latest.yml` and the installers on any
 * static host) or `github:owner/repo` (GitHub Releases of a public repository). Plain http is
 * refused unless `allowHttp` (tests); anything else is not a source.
 */
export function parseOverride(text: string | undefined | null, allowHttp = false): UpdateSource | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const gh = /^github:([^/\s]+)\/([^/\s]+)$/.exec(t);
  if (gh) return SLUG.test(gh[1] ?? "") && SLUG.test(gh[2] ?? "") ? { kind: "github", owner: gh[1] as string, repo: gh[2] as string } : null;
  try {
    const url = new URL(t);
    if (url.protocol === "https:" || (allowHttp && url.protocol === "http:")) return { kind: "generic", url: url.toString() };
  // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
  } catch {
    /* not a URL */
  }
  return null;
}

/** electron-builder writes `resources/app-update.yml` from `publish`; read the few keys it has. */
export function parseBundledSource(yaml: string): UpdateSource {
  const get = (key: string) => new RegExp(`^${key}:\\s*(.+?)\\s*$`, "m").exec(yaml)?.[1]?.replace(/^['"]|['"]$/g, "");
  const provider = get("provider");
  if (provider === "github") {
    const owner = get("owner");
    const repo = get("repo");
    return owner && repo && SLUG.test(owner) && SLUG.test(repo) ? { kind: "github", owner, repo } : { kind: "none" };
  }
  if (provider === "generic") {
    const url = get("url");
    // A template placeholder (never a real host) means nobody chose hosting yet.
    if (!url || /\.invalid(\/|$)/.test(url)) return { kind: "none" };
    return parseOverride(url) ?? { kind: "none" };
  }
  return { kind: "none" };
}

export function readBundledSource(resourcesPath: string | undefined): UpdateSource {
  if (!resourcesPath) return { kind: "none" };
  try {
    return parseBundledSource(readFileSync(path.join(resourcesPath, "app-update.yml"), "utf8"));
  } catch {
    return { kind: "none" };
  }
}

export function sourceLabel(s: UpdateSource): string | null {
  if (s.kind === "github") return `GitHub Releases, ${s.owner}/${s.repo}`;
  if (s.kind === "generic") return new URL(s.url).host;
  return null;
}

/**
 * The name to ask about when updates would come from somewhere other than the built-in GitHub
 * Releases feed: the feed's host, or `github.com/owner/repo` for a GitHub override. null for
 * the built-in source (nothing to confirm).
 */
export function foreignFeedHost(source: UpdateSource, overridden: boolean): string | null {
  if (source.kind === "generic") return new URL(source.url).host;
  if (source.kind === "github" && overridden) return `github.com/${source.owner}/${source.repo}`;
  return null;
}

export function feedOf(s: UpdateSource): FeedOptions | null {
  if (s.kind === "github") return { provider: "github", owner: s.owner, repo: s.repo };
  if (s.kind === "generic") return { provider: "generic", url: s.url };
  return null;
}

/* ---------------- can this install update itself ---------------- */

export type Support = { ok: true } | { ok: false; reason: string };

export type InstallEnv = {
  platform: string;
  isPackaged: boolean;
  appImage: string | undefined;
  /** Linux: installed from a pacman package (the AUR `ade-desktop-bin`), by its `package-type` marker or `/opt/ade-desktop`. */
  hasPacman?: boolean;
  /** macOS: the app is signed with a real identity. */
  macSigned?: boolean;
};

/** Can this install update itself, and if not, what should it say instead. */
export function detectSupport(env: InstallEnv): Support {
  if (!env.isPackaged) return { ok: false, reason: "Development build: update it with `git pull`, then restart `npm run desktop`." };
  if (env.platform === "linux") {
    if (env.appImage) return { ok: true };
    return {
      ok: false,
      reason: env.hasPacman ? "Installed with pacman: update with Omarchy's Update (or `yay -Syu`)." : "This install updates through your package manager.",
    };
  }
  if (env.platform === "darwin")
    return env.macSigned
      ? { ok: true }
      : { ok: false, reason: "This build isn't signed, and macOS only updates signed apps. Download the new DMG to update." };
  return { ok: true };
}

/** Linux: was this app installed by pacman? The AUR package writes `resources/package-type`; `/opt/ade-desktop` is the fallback. */
export function isPacmanInstall(resourcesPath: string | undefined, execPath: string): boolean {
  if (execPath.startsWith("/opt/ade-desktop/")) return true;
  if (!resourcesPath) return false;
  try {
    return readFileSync(path.join(resourcesPath, "package-type"), "utf8").trim() === "pacman";
  } catch {
    return false;
  }
}

/**
 * Linux: an AppImage started with `--appimage-extract-and-run` (Omarchy and Arch ship no FUSE 2)
 * runs from an `appimage_extracted_<hash>` folder. electron-updater relaunches the new AppImage
 * with no arguments, which can't start without FUSE 2, so "Restart to update" closed the app for
 * good. The AppImage runtime also reads APPIMAGE_EXTRACT_AND_RUN=1, and the relaunch inherits this
 * process's environment: set it before installing.
 */
export function prepareRelaunch(env: NodeJS.ProcessEnv, execPath: string, platform: string): void {
  if (platform === "linux" && /\/appimage_extracted_[^/]+\//.test(execPath)) env["APPIMAGE_EXTRACT_AND_RUN"] = "1";
}

/** `codesign -dv` output: signed by a real identity (not ad hoc, not unsigned). */
export function parseCodesign(output: string): boolean {
  if (/code object is not signed/i.test(output)) return false;
  if (/Signature=adhoc/i.test(output)) return false;
  return /^Authority=/m.test(output);
}

/** Is the running app signed with a real identity (macOS only; reads `codesign -dv`). */
export function isMacSigned(): boolean {
  try {
    const out = spawnSync("codesign", ["-dv", "--verbose=2", process.execPath.replace(/\/Contents\/MacOS\/[^/]+$/, "")], { encoding: "utf8", timeout: 10_000 });
    return parseCodesign(`${out.stdout}\n${out.stderr}`);
  } catch {
    return false;
  }
}

/* ---------------- release notes ---------------- */

/** electron-updater gives notes as HTML, markdown, a list per version, or nothing. Show text only. */
export function notesText(raw: unknown): string | null {
  let text = "";
  if (typeof raw === "string") text = raw;
  else if (Array.isArray(raw))
    text = raw
      .map((n) => {
        const note = n && typeof n === "object" ? (n as Record<string, unknown>) : {};
        return typeof note["note"] === "string" ? `${typeof note["version"] === "string" ? `${note["version"]}\n` : ""}${note["note"]}` : "";
      })
      .filter(Boolean)
      .join("\n\n");
  text = text
    .replace(/<\s*(br|\/p|\/li|\/h[1-6]|\/div)\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text.slice(0, 4000) : null;
}

/* ---------------- settings ---------------- */

const SETTINGS_FILE = "settings.json";

type Settings = { autoUpdate: boolean; updateSource: string | null; /** Feed hosts the person agreed to get updates from. */ confirmedFeeds: string[] };

export function loadSettings(userData: string): Settings {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(userData, SETTINGS_FILE), "utf8"));
    const o = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    const feeds = Array.isArray(o["confirmedFeeds"]) ? o["confirmedFeeds"].filter((h): h is string => typeof h === "string") : [];
    return { autoUpdate: o["autoUpdate"] !== false, updateSource: typeof o["updateSource"] === "string" ? o["updateSource"] : null, confirmedFeeds: feeds };
  } catch {
    return { autoUpdate: true, updateSource: null, confirmedFeeds: [] };
  }
}

function writeSettings(userData: string, next: Settings): void {
  mkdirSync(userData, { recursive: true });
  const { autoUpdate, updateSource, confirmedFeeds } = next;
  writeFileSync(
    path.join(userData, SETTINGS_FILE),
    JSON.stringify({ autoUpdate, ...(updateSource ? { updateSource } : {}), ...(confirmedFeeds.length ? { confirmedFeeds } : {}) }) + "\n",
    { mode: 0o600 },
  );
}

/** Remember that the person agreed to updates from this feed host. */
export function saveConfirmedFeed(userData: string, host: string): void {
  const s = loadSettings(userData);
  if (!s.confirmedFeeds.includes(host)) writeSettings(userData, { ...s, confirmedFeeds: [...s.confirmedFeeds, host] });
}

/** On unless the person switched it off. */
export function loadAutoUpdate(userData: string): boolean {
  return loadSettings(userData).autoUpdate;
}

export function saveAutoUpdate(userData: string, enabled: boolean): void {
  writeSettings(userData, { ...loadSettings(userData), autoUpdate: enabled });
}

/* ---------------- the state machine ---------------- */

export type UpdaterOptions = {
  /** null when this install can't update; the machine then never acts. */
  updater: UpdaterLike | null;
  support: Support;
  source: UpdateSource;
  /** Tell electron-updater to use `source` instead of its bundled app-update.yml. */
  overrideFeed?: boolean;
  /**
   * Set when updates would come from somewhere other than the built-in GitHub feed (see
   * `foreignFeedHost`). Nothing is checked or downloaded until the person confirms that host once.
   */
  feedHost?: string | null;
  /** Hosts already confirmed on this computer. */
  confirmedFeeds?: readonly string[];
  confirmFeed?(host: string): void;
  /** Runs right before quit-and-install (see `prepareRelaunch`). */
  beforeInstall?(): void;
  version: string;
  enabled: boolean;
  save(enabled: boolean): void;
  onChange(): void;
  /** Runs `fn` every `ms` until the returned function is called. Default: setInterval (unref'd). */
  every?: (fn: () => void, ms: number) => () => void;
  now?: () => Date;
};

const realEvery = (fn: () => void, ms: number) => {
  const t = setInterval(fn, ms);
  t.unref();
  return () => clearInterval(t);
};

export class Updater {
  #o: UpdaterOptions;
  #s: UpdateState;
  #stopTimer: (() => void) | null = null;

  constructor(o: UpdaterOptions) {
    this.#o = o;
    this.#s = {
      version: o.version,
      supported: o.support.ok,
      reason: o.support.ok ? null : o.support.reason,
      enabled: o.enabled,
      status: "idle",
      available: null,
      notes: null,
      progress: 0,
      error: null,
      source: sourceLabel(o.source),
      feedHost: o.feedHost ?? null,
      lastChecked: null,
    };
    const u = o.updater;
    if (!u || !o.support.ok) return;
    // Nothing downloads or installs unless the person asks.
    u.autoDownload = false;
    u.autoInstallOnAppQuit = false;
    const feed = feedOf(o.source);
    if (o.overrideFeed && feed) u.setFeedURL?.(feed);
    u.on("checking-for-update", () => this.#set({ status: "checking", error: null }));
    u.on("update-available", (info) =>
      this.#set({ status: "available", available: info.version, notes: notesText(info.releaseNotes), lastChecked: this.#stamp() }),
    );
    u.on("update-not-available", () => this.#set({ status: "uptodate", available: null, notes: null, lastChecked: this.#stamp() }));
    u.on("download-progress", (p) => this.#set({ status: "downloading", progress: Math.max(0, Math.min(100, Math.round(p.percent))) }));
    u.on("update-downloaded", (info) => this.#set({ status: "ready", available: info.version, progress: 100 }));
    u.on("error", (e) => this.#set({ status: "error", error: e.message || "The update failed." }));
  }

  /** The automatic-checks setting (also for installs that can't update themselves). */
  get autoEnabled(): boolean {
    return this.#s.enabled;
  }

  get state(): UpdateState {
    return { ...this.#s };
  }

  #stamp(): string {
    return (this.#o.now?.() ?? new Date()).toISOString();
  }

  #set(patch: Partial<UpdateState>) {
    this.#s = { ...this.#s, ...patch };
    this.#o.onChange();
  }

  /** A non-built-in feed the person hasn't agreed to yet: nothing is checked or downloaded. */
  get #unconfirmed(): boolean {
    const host = this.#o.feedHost;
    return Boolean(host) && !(this.#o.confirmedFeeds ?? []).includes(host as string);
  }

  /** "Updates will come from <host>": the person agrees once, per host; then the first check runs. */
  async confirmSource(host: string): Promise<void> {
    if (!this.#unconfirmed || host !== this.#o.feedHost) return;
    this.#o.confirmedFeeds = [...(this.#o.confirmedFeeds ?? []), host];
    this.#o.confirmFeed?.(host);
    this.#set({ status: "idle" });
    this.#schedule();
    await this.check();
  }

  /** Can it look for updates at all: a supported install with an update source. */
  get #canCheck(): boolean {
    return Boolean(this.#o.updater) && this.#s.supported && this.#o.source.kind !== "none" && !this.#unconfirmed;
  }

  #schedule() {
    this.#stopTimer?.();
    this.#stopTimer = null;
    if (!this.#s.enabled || !this.#canCheck) return;
    this.#stopTimer = (this.#o.every ?? realEvery)(() => void this.#auto(), CHECK_EVERY_MS);
  }

  /** A scheduled check: never while a download runs or its result waits for a restart. */
  async #auto(): Promise<void> {
    if (!this.#s.enabled || this.#s.status === "ready" || this.#s.status === "downloading") return;
    await this.check();
  }

  /** App start: look once if automatic checks are on, then every 6 hours. */
  async start(): Promise<void> {
    this.#schedule();
    if (this.#s.supported && this.#o.source.kind === "none") this.#set({ status: "no-source" });
    else if (this.#s.supported && this.#unconfirmed) this.#set({ status: "confirm" });
    if (this.#s.enabled) await this.#auto();
  }

  stop(): void {
    this.#stopTimer?.();
    this.#stopTimer = null;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (enabled === this.#s.enabled) return;
    this.#o.save(enabled);
    this.#set({ enabled });
    this.#schedule();
    if (enabled) await this.#auto();
  }

  /** "Check now", and the automatic checks. Works with the setting off. */
  async check(): Promise<void> {
    const u = this.#o.updater;
    if (!this.#s.supported) return;
    if (this.#o.source.kind === "none") return this.#set({ status: "no-source", error: null });
    if (this.#unconfirmed) return this.#set({ status: "confirm", error: null });
    if (!u || this.#s.status === "checking" || this.#s.status === "downloading" || this.#s.status === "ready") return;
    this.#set({ status: "checking", error: null });
    try {
      await u.checkForUpdates();
    } catch (e) {
      this.#set({ status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }

  async download(): Promise<void> {
    const u = this.#o.updater;
    if (!u || this.#s.status !== "available" || this.#unconfirmed) return;
    this.#set({ status: "downloading", progress: 0, error: null });
    try {
      await u.downloadUpdate();
    } catch (e) {
      this.#set({ status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }

  install(): void {
    if (!this.#o.updater || this.#s.status !== "ready") return;
    this.#o.beforeInstall?.();
    this.#o.updater.quitAndInstall(false, true);
  }
}

/**
 * A scripted updater with no network, for unit tests. It offers `offer` (or "up to date" when
 * null) on each check.
 */
export class FakeUpdater implements UpdaterLike {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  calls: string[] = [];
  feed: FeedOptions | null = null;
  /** Set to make the next call reject. */
  failWith: Error | null = null;
  #listeners = new Map<string, ((...args: never[]) => void)[]>();
  offer: string | null;
  notes: unknown = undefined;
  constructor(offer: string | null = "9.9.9") {
    this.offer = offer;
  }
  on(event: string, fn: (...args: never[]) => void): this {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), fn]);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of this.#listeners.get(event) ?? []) (fn as (...a: unknown[]) => void)(...args);
  }
  setFeedURL(options: FeedOptions) {
    this.feed = options;
  }
  async checkForUpdates() {
    this.calls.push("check");
    if (this.failWith) throw this.failWith;
    this.emit("checking-for-update");
    if (this.offer) this.emit("update-available", { version: this.offer, releaseNotes: this.notes });
    else this.emit("update-not-available");
  }
  async downloadUpdate() {
    this.calls.push("download");
    if (this.failWith) throw this.failWith;
    this.emit("download-progress", { percent: 50 });
    this.emit("update-downloaded", { version: this.offer });
  }
  quitAndInstall() {
    this.calls.push("install");
  }
}
