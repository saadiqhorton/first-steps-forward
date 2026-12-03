// Launch helpers for the Electron e2e tests. Every launch is isolated: HOME, USERPROFILE,
// the XDG folders, TMPDIR and userData all live in a short folder under the repo's
// test-tmp/ (Chromium's socket path limit is 107 bytes), the local ADE port is an
// ephemeral port (never 3100), and the keyring is never touched (--password-store=basic).
import { _electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deadPort } from "../test/fixtures/ade-fixture.ts";

export const DESKTOP = path.resolve(import.meta.dirname, "..");
const REPO = path.dirname(DESKTOP);

export function tmpRoot(): string {
  const base = process.env["ADE_DESKTOP_TEST_TMP"] ?? path.join(REPO, "test-tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(path.join(base, "e"));
}

export type Launched = {
  app: ElectronApplication;
  shell: Page;
  root: string;
  localPort: number;
  close(): Promise<void>;
  /** Quit the app, leaving its folder for `launch({ root })` (a restart). Nothing is cleared. */
  quit(): Promise<void>;
};

export type LaunchOptions = {
  /** Directories placed first on PATH (fake `ade` / `npx`). */
  pathFirst?: string[];
  /** PATH is only `pathFirst` plus a dir holding `node`: no real ade or npx. */
  isolatedPath?: boolean;
  localPort?: number;
  maxLive?: number;
  /** Let the app look for a `tailscale` CLI (a fake on PATH). Off, it never looks. */
  tailscale?: boolean;
  /** Replace the mDNS browser with the test fake (see `main(app, api => api.lan.up(...))`). */
  fakeMdns?: boolean;
  env?: Record<string, string>;
  /** Reuse this folder (userData, HOME) from an earlier launch: an app restart. */
  root?: string;
  /** Extra Chromium switches (e.g. the fake microphone). */
  args?: string[];
};

/** A bin dir with a `node` link, so `#!/usr/bin/env node` scripts work on an isolated PATH. */
export function binDir(root: string): string {
  const dir = path.join(root, "bin");
  mkdirSync(dir, { recursive: true });
  try {
    symlinkSync(process.execPath, path.join(dir, "node"));
  } catch {
    /* exists */
  }
  return dir;
}

export function writeScript(dir: string, name: string, source: string): string {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/usr/bin/env node\n${source}`);
  chmodSync(file, 0o755);
  return file;
}

export async function launch(opts: LaunchOptions = {}): Promise<Launched> {
  const root = opts.root ?? tmpRoot();
  const home = path.join(root, "h");
  const tmp = path.join(root, "t");
  for (const d of [home, tmp]) mkdirSync(d, { recursive: true });
  const localPort = opts.localPort ?? (await deadPort());
  const basePath = opts.isolatedPath ? [binDir(root)] : [process.env["PATH"] ?? ""];
  const env: Record<string, string> = {
    PATH: [...(opts.pathFirst ?? []), ...basePath].filter(Boolean).join(path.delimiter),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    ADE_DESKTOP_USER_DATA: path.join(root, "u"),
    ADE_DESKTOP_LOCAL_PORT: String(localPort),
    ADE_DESKTOP_E2E: "1",
    ...(opts.tailscale ? {} : { ADE_DESKTOP_TAILSCALE_CLI: "none" }),
    ADE_DESKTOP_FAKE_MDNS: opts.fakeMdns === false ? "0" : "1",
    ...(opts.maxLive ? { ADE_DESKTOP_MAX_LIVE: String(opts.maxLive) } : {}),
    ...(process.env["electron_config_cache"] ? { electron_config_cache: process.env["electron_config_cache"] } : {}),
    ...opts.env,
  };
  const app = await _electron.launch({
    args: ["--password-store=basic", "--ozone-platform=headless", ...(opts.args ?? []), DESKTOP],
    cwd: DESKTOP,
    env,
    timeout: 30_000,
  });
  const shell = await app.firstWindow();
  await shell.waitForLoadState("domcontentloaded");
  await expect(shell.locator(".shell[data-platform]")).toBeVisible();
  return {
    app,
    shell,
    root,
    localPort,
    async quit() {
      await app.close().catch(() => undefined);
    },
    async close() {
      // ADE started from the app outlives it by design; tests stop their fake one first.
      await main(app, (api) => api.reset()).catch(() => undefined);
      await app.close().catch(() => undefined);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export type TestApi = {
  state(): import("../shared/types.ts").ShellState;
  views(): { id: string; visible: boolean; url: string; painted: boolean; bounds: { width: number; height: number } }[];
  liveOrder(): string[];
  externalOpened(): string[];
  speechSessions(): { samples: number; audible: number; aborted: boolean }[];
  serversFile(): string;
  credentialsFile(): string;
  pairingOf(id: string): { paired: boolean; remembered: boolean; fingerprint: string | null; url: string | null; deviceId: string | null };
  partitionFetch(id: string, url: string): Promise<{ ok: true; status: number } | { ok: false; error: string }>;
  repin(id: string, fingerprint: string): void;
  removeDeviceCookie(id: string, origin: string): Promise<void>;
  cookiesOf(id: string): Promise<{ name: string; httpOnly: boolean; secure: boolean; sameSite: string; session: boolean; expirationDate: number | null }[]>;
  reset(): Promise<void>;
  discovery(): { running: boolean; network: { origin: string; name: string; version: string; display: string }[]; tailscale: { origin: string; name: string; version: string; display: string }[] };
  scanDiscovery(): Promise<void>;
  pollAttention(): Promise<void>;
  checkServerUpdates(force: boolean): Promise<void>;
  /** How many times Restart to update reached the (stubbed) quit-and-install. */
  installCalls(): number;
  lan: {
    up(s: { key: string; name: string; host: string; port: number; addresses: string[] }): unknown;
    down(key: string): unknown;
    fail(message: string): unknown;
    starts(): number;
    stops(): number;
  };
};

/** Call the main process's test API (only present with ADE_DESKTOP_E2E=1). */
export async function main<T, A = undefined>(
  app: ElectronApplication,
  fn: (api: TestApi, arg: A) => T | Promise<T>,
  arg?: A,
): Promise<T> {
  return app.evaluate(
    async (_electron, { src, arg }) => {
      const api = (globalThis as unknown as { __adeDesktop: unknown }).__adeDesktop;
      return new Function("api", "arg", `return (${src})(api, arg)`)(api, arg);
    },
    { src: fn.toString(), arg },
  ) as Promise<T>;
}

/** The page of a server view, by origin. */
export async function serverPage(app: ElectronApplication, origin: string): Promise<Page> {
  await expect.poll(() => app.windows().some((w) => w.url().startsWith(origin)), { timeout: 15_000 }).toBe(true);
  return app.windows().find((w) => w.url().startsWith(origin)) as Page;
}

/** Connect by typing an address into the connect screen. */
export async function connectByAddress(shell: Page, address: string): Promise<void> {
  const input = shell.getByRole("combobox", { name: "Server address or name" });
  await input.fill(address);
  await input.press("Enter");
}

/** A fake `tailscale` on a PATH dir: prints `status` as JSON and appends a line to `callsFile` per call. */
export function writeFakeTailscale(dir: string, status: unknown, callsFile: string): void {
  writeScript(
    dir,
    "tailscale",
    `process.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(callsFile)}, process.argv.slice(2).join(" ") + "\\n");
if (process.argv[2] === "status" && process.argv[3] === "--json") console.log(${JSON.stringify(JSON.stringify(status))});
else process.exit(2);
`,
  );
}
