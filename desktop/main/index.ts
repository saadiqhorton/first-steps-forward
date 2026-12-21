// FSF Desktop main process entry.
import { app, Menu, net, protocol, safeStorage, session } from "electron";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FSF_PORT } from "../shared/address.ts";
import { e2eEnabled } from "../shared/e2e-gate.ts";
import { ATTENTION_MS } from "./attention.ts";
import { Desktop } from "./desktop.ts";
import { BonjourLan, FakeLan } from "./lan.ts";
import { scanTailscale, TAILSCALE_PORT } from "./tailscale.ts";
import { hardenAllContents, hardenSession } from "./security.ts";
import { SpeechService } from "./speech/service.ts";
import { safeStorageEncryptor, type Encryptor } from "./pairing/credentials.ts";
import { denyCertificateError } from "./pairing/pin.ts";
import electronUpdater from "electron-updater";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  detectSupport,
  isMacSigned,
  isPacmanInstall,
  loadSettings,
  parseOverride,
  prepareRelaunch,
  readBundledSource,
  saveAutoUpdate,
  saveConfirmedFeed,
  foreignFeedHost,
  Updater,
  type UpdaterLike,
} from "./updater.ts";
import { applyHarnessPath } from "../../src/local/harness-path.mjs";
import { runCommand } from "../../src/local/spawn.mjs";
import { userDataDir } from "./user-data.ts";


const here = import.meta.dirname;
/** The sign-in helper for ssh's prompts: a POSIX sh script, or the Windows .cmd (unverified). */
function askpassHelperPath(): string {
  const name = process.platform === "win32" ? "fsf-askpass.cmd" : "fsf-askpass";
  return app.isPackaged ? path.join(process.resourcesPath, name) : path.join(here, "../../resources", name);
}
const SHELL_SCHEME = "fsf-shell";
const SHELL_ORIGIN = `${SHELL_SCHEME}://app`;
const RENDERER_DIR = path.join(here, "../renderer");

// Strict CSP for the shell renderer (served by the fsf-shell: protocol below).
const SHELL_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
// The Vite dev server needs inline scripts (React refresh) and its HMR socket.
const DEV_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(`${name} must be an integer from ${min} to ${max}, got ${raw}`);
  return n;
}

// userData stays appData/"FSF Desktop" whatever productName says (user-data.ts);
// tests and side-by-side runs pick another folder with FSF_DESKTOP_USER_DATA.
app.setPath("userData", userDataDir(app.getPath("appData"), process.env));
// Tests and side-by-side runs: a separate local FSF port.
const LOCAL_PORT = intEnv("FSF_DESKTOP_LOCAL_PORT", FSF_PORT, 1, 65535);
const MAX_LIVE = intEnv("FSF_DESKTOP_MAX_LIVE", 4, 1, 32);
// Tests: the FSF port on an ssh server (default 3100). The e2e puts its fake remote FSF on another port.
const SSH_REMOTE_PORT = intEnv("FSF_DESKTOP_SSH_REMOTE_PORT", FSF_PORT, 1, 65535);

// Linux: Hyprland and other window managers aren't on Chromium's list of desktops with a
// keyring, so it would fall back to a plaintext store. Ask for libsecret explicitly,
// unless the launch already chose (tests pass --password-store=basic).
if (process.platform === "linux" && !app.commandLine.hasSwitch("password-store"))
  app.commandLine.appendSwitch("password-store", "gnome-libsecret");

app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  {
    scheme: SHELL_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);
app.on("web-contents-created", (_event, contents) => hardenAllContents(contents));
// A certificate Chromium rejects is never accepted by asking. A paired server's own certificate
// is accepted only by its partition's pin (setCertificateVerifyProc), which never reaches here.
app.on("certificate-error", denyCertificateError);

/**
 * Test-only (FSF_DESKTOP_E2E=1): a stand-in for the OS keyring, so remembered-device tests need
 * neither libsecret nor a desktop session. `FSF_DESKTOP_TEST_KEYRING=none` behaves like
 * Linux's `basic_text`: not usable. The key comes from the environment, so a restart of the
 * app in a test can read what the previous run wrote.
 */
function testEncryptor(mode: string, secret: string): Encryptor {
  if (mode === "none")
    return {
      backend: "basic_text",
      usable: false,
      encrypt: () => {
        throw new Error("no keyring");
      },
      decrypt: () => {
        throw new Error("no keyring");
      },
    };
  const key = Buffer.from(secret.padEnd(32, "0").slice(0, 32), "utf8");
  return {
    backend: "test-keyring",
    usable: true,
    encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      return Buffer.concat([
        iv,
        cipher.update(plain, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    },
    decrypt(text) {
      const data = Buffer.from(text, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(data.length - 16));
      return Buffer.concat([
        decipher.update(data.subarray(12, data.length - 16)),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}

function serveShell() {
  protocol.handle(SHELL_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response("Not found", { status: 404 });
    const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.normalize(path.join(RENDERER_DIR, rel));
    if (!file.startsWith(RENDERER_DIR + path.sep))
      return new Response("Not found", { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString()).catch(() => null);
    if (!response || !response.ok) return new Response("Not found", { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("content-security-policy", SHELL_CSP);
    headers.set("x-content-type-options", "nosniff");
    return new Response(response.body, { status: 200, headers });
  });
}

function setMenu() {
  if (process.platform !== "darwin") return Menu.setApplicationMenu(null);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]),
  );
}

let desktop: Desktop | null = null;

app.whenReady().then(async () => {
  await applyHarnessPath({ env: process.env, run: runCommand, login: true }).catch(() => undefined);
  const devUrl = !app.isPackaged ? process.env["ELECTRON_RENDERER_URL"] : undefined;
  const shellUrl = devUrl ?? `${SHELL_ORIGIN}/index.html`;
  hardenSession(session.defaultSession, new Set());
  if (devUrl) {
    session.defaultSession.webRequest.onHeadersReceived(
      { urls: [`${new URL(devUrl).origin}/*`] },
      (details, callback) =>
        callback({
          responseHeaders: { ...details.responseHeaders, "content-security-policy": [DEV_CSP] },
        }),
    );
  } else {
    serveShell();
  }
  setMenu();
  const backend = process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : "os";
  // Test-only switches (honored only under FSF_DESKTOP_E2E=1 in an unpackaged app): a fake mDNS browser, another
  // Tailscale probe port, no Tailscale CLI at all, and a fast attention poll.
  const e2e = e2eEnabled(process.env, app.isPackaged);
  const tailscalePort = e2e
    ? intEnv("FSF_DESKTOP_TAILSCALE_PORT", TAILSCALE_PORT, 1, 65535)
    : TAILSCALE_PORT;
  const encryptor =
    e2e && process.env["FSF_DESKTOP_TEST_KEYRING"]
      ? testEncryptor(
          process.env["FSF_DESKTOP_TEST_KEYRING"],
          process.env["FSF_DESKTOP_TEST_KEYRING_SECRET"] ?? "test-secret",
        )
      : safeStorageEncryptor(safeStorage, backend);
  const noTailscale = e2e && process.env["FSF_DESKTOP_TAILSCALE_CLI"] === "none";
  // Updates: electron-updater is only touched on an install that can use it (AppImage, Windows
  // installer, signed macOS). Where from: `publish` in electron-builder.yml (GitHub Releases),
  // which electron-builder bakes into resources/app-update.yml, or the override in
  // settings.json ("updateSource") / FSF_DESKTOP_UPDATE_URL: an https generic feed or
  // "github:owner/repo". Checks run at start and every 6 hours unless switched off.
  const userData = app.getPath("userData");
  const settings = loadSettings(userData);
  const override = parseOverride(
    e2e
      ? process.env["FSF_DESKTOP_UPDATE_URL"]
      : (process.env["FSF_DESKTOP_UPDATE_URL"] ?? settings.updateSource),
    e2e,
  );
  const source = override ?? readBundledSource(process.resourcesPath);
  // E2E (FSF_DESKTOP_E2E=1): pretend to be an AppImage so the real electron-updater runs against a fixture feed.
  const forced = e2e && process.env["FSF_DESKTOP_E2E_INSTALL"] === "appimage";
  const support = forced
    ? ({ ok: true } as const)
    : detectSupport({
        platform: process.platform,
        isPackaged: app.isPackaged,
        appImage: process.env["APPIMAGE"],
        hasPacman:
          process.platform === "linux" && isPacmanInstall(process.resourcesPath, process.execPath),
        macSigned: process.platform === "darwin" && app.isPackaged ? isMacSigned() : false,
      });
  let real: UpdaterLike | null = null;
  if (support.ok) {
    real = electronUpdater.autoUpdater as unknown as UpdaterLike;
    if (forced) {
      electronUpdater.autoUpdater.forceDevUpdateConfig = true;
      // Unpackaged, there is no resources/app-update.yml: give the updater its cache folder name from userData.
      const cfg = path.join(userData, "dev-app-update.yml");
      mkdirSync(userData, { recursive: true });
      writeFileSync(
        cfg,
        `provider: generic\nurl: ${override?.kind === "generic" ? override.url : "http://127.0.0.1:9/"}\nupdaterCacheDirName: fsf-desktop-updater\n`,
      );
      electronUpdater.autoUpdater.updateConfigPath = cfg;
      // The test must never quit the app or run an installer: count the call instead.
      real.quitAndInstall = () => {
        const g = globalThis as Record<string, unknown>;
        g["__fsfInstallCalls"] = Number(g["__fsfInstallCalls"] ?? 0) + 1;
      };
    }
  }
  const updater = new Updater({
    updater: real,
    support,
    source,
    overrideFeed: override !== null,
    feedHost: foreignFeedHost(source, override !== null),
    confirmedFeeds: settings.confirmedFeeds,
    confirmFeed: (host) => saveConfirmedFeed(userData, host),
    beforeInstall: () => prepareRelaunch(process.env, process.execPath, process.platform),
    version: app.getVersion(),
    enabled: settings.autoUpdate,
    save: (enabled) => saveAutoUpdate(userData, enabled),
    onChange: () => desktop?.push(),
  });
  desktop = new Desktop({
    updater,
    lan: e2e && process.env["FSF_DESKTOP_FAKE_MDNS"] === "1" ? new FakeLan() : new BonjourLan(),
    tailscale: () => scanTailscale({ port: tailscalePort, ...(noTailscale ? { cli: null } : {}) }),
    serverUpdateMs: e2e
      ? intEnv("FSF_DESKTOP_SERVER_UPDATE_MS", 6 * 60 * 60 * 1000, 100, 6 * 60 * 60 * 1000)
      : 6 * 60 * 60 * 1000,
    attentionMs: e2e
      ? intEnv("FSF_DESKTOP_ATTENTION_MS", ATTENTION_MS, 100, 600_000)
      : ATTENTION_MS,
    userData: app.getPath("userData"),
    localPort: LOCAL_PORT,
    sshRemotePort: SSH_REMOTE_PORT,
    maxLive: MAX_LIVE,
    preload: path.join(here, "../preload/index.cjs"),
    speechPreload: path.join(here, "../preload/speech.cjs"),
    speech: new SpeechService({ userData, workerPath: path.join(here, "speech-worker.js"), e2e }),
    shellUrl,
    encryptor,
    platform: process.platform,
    sshAskpassHelper: askpassHelperPath(),
  });
  desktop.createWindow();
  void updater.start();
  if (e2e) (globalThis as Record<string, unknown>)["__fsfDesktop"] = desktop.testApi();
});

// FSF started from here keeps running after quit: an agent may be mid-turn.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (desktop && !desktop.win) desktop.createWindow();
});
