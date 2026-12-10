// Security baseline (desktop-security-electron skill):
// - every web contents: contextIsolation, sandbox, no nodeIntegration, no <webview>;
// - server views: the ONLY preload is the speech one (preload/speech.ts), which exposes
//   window.adeDesktop.speech and nothing else; the main frame stays on its server's origin,
//   anything else goes to the OS browser (http/https only); no in-app windows;
// - permissions are denied unless ADE needs them (see SERVER_PERMISSIONS), and the microphone
//   (audio only, never camera or screen) is allowed only for the view's own server origin.
import { app, shell, systemPreferences, type Session, type WebContents, type WebPreferences } from "electron";
import { isWebUrl, sameOrigin } from "../shared/address.ts";
import { RateLimiter } from "../shared/rate-limit.ts";
import { e2eEnabled } from "../shared/e2e-gate.ts";
import { installPermissionRules, type HardenOptions, type PermissionSession } from "./permissions.ts";

export { mediaAllowed } from "./permissions.ts";

/**
 * What ADE's web UI uses (checked in src/): `navigator.clipboard.writeText` (copy buttons)
 * and element fullscreen (the browser pane). ADE shows no web notifications. Its dictation
 * asks for the microphone, which is decided separately by `mediaAllowed` (audio only, own origin).
 */
export const SERVER_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-sanitized-write", "fullscreen"]);

export const SECURE_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webviewTag: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  enableBlinkFeatures: "",
  spellcheck: false,
} satisfies WebPreferences;

const externalLog: string[] = [];

/** A server page can't flood the person's browser: at most 3 opens per 10 seconds per view. */
export const externalLimiter = new RateLimiter(3, 10_000);

/**
 * Open an http(s) URL in the OS browser; anything else is dropped. `viewKey` is the view the
 * request came from; past the limit the open is dropped and logged.
 */
export function openExternal(url: string, viewKey: string | number = "app"): boolean {
  if (!isWebUrl(url)) return false;
  if (!externalLimiter.allow(viewKey)) {
    console.warn(`ade-desktop: dropped an external open from view ${viewKey} (more than 3 in 10 seconds)`);
    return false;
  }
  // E2E runs record instead of opening the tester's real browser.
  if (e2eEnabled(process.env, app.isPackaged)) {
    externalLog.push(url);
    return true;
  }
  // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
  void shell.openExternal(url).catch(() => undefined);
  return true;
}

export function externalOpened(): string[] {
  return [...externalLog];
}

/** macOS asks the person once, the first time ADE Desktop uses the microphone; elsewhere there is no such step. */
export async function systemMicAccess(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (status === "granted") return true;
  if (status === "not-determined") return systemPreferences.askForMediaAccess("microphone");
  return false;
}

const hardenedSessions = new WeakSet<Session>();

export function hardenSession(ses: Session, allowed: ReadonlySet<string>, options: HardenOptions = {}): void {
  if (hardenedSessions.has(ses)) return;
  hardenedSessions.add(ses);
  installPermissionRules(ses as unknown as PermissionSession, allowed, { ...options, micAccess: options.micAccess ?? systemMicAccess });
  ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  ses.setDevicePermissionHandler(() => false);
}

/** A server view: the main frame may only navigate within `origin`. */
export function hardenServerContents(contents: WebContents, origin: string): void {
  const guard = (event: { preventDefault(): void }, url: string) => {
    if (sameOrigin(url, origin)) return;
    event.preventDefault();
    openExternal(url, contents.id);
  };
  contents.on("will-navigate", (event) => guard(event, event.url));
  contents.on("will-redirect", (event) => {
    if (event.isMainFrame) guard(event, event.url);
  });
  contents.once("destroyed", () => externalLimiter.forget(contents.id));
  contents.setWindowOpenHandler(({ url }) => {
    if (url !== "about:blank") openExternal(url, contents.id);
    return { action: "deny" };
  });
}

/** The shell renderer never navigates and never opens windows. */
export function hardenShellContents(contents: WebContents, shellOrigin: () => string): void {
  contents.on("will-navigate", (event) => {
    if (!sameOrigin(event.url, shellOrigin())) event.preventDefault();
  });
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}

/** Applies to every web contents the app ever creates. */
export function hardenAllContents(contents: WebContents): void {
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => {
    if (!isWebUrl(event.url) && !event.url.startsWith("about:") && !event.url.startsWith("ade-shell:") && !event.url.startsWith("data:"))
      event.preventDefault();
  });
}
