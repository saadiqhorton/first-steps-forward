// One window: the shell renderer (rail + connect screen) and one WebContentsView per
// server, each in its own `persist:server-<id>` session partition. Switching servers
// shows and hides views; at most `maxLive` stay loaded (least recently used unloads).
import {
  BrowserWindow,
  ipcMain,
  session,
  WebContentsView,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { displayOf, FSF_PORT, isLoopbackHost, parseAddress, sameOrigin, type ParsedAddress } from "../shared/address.ts";
import { CH, isAddressText, isBoolean, isSignInAnswer, isUpdateChoice, isPassword, isPromptId, isRect, isRgbColor, isServerId } from "../shared/ipc.ts";
import { shortFingerprint } from "./pairing/fingerprint.ts";
import { dedupeDiscovered, monogramOf, parseHello } from "../shared/discovery.ts";
import type { ConnectResult, DiscoveredServer, ForgetResult, PairResult, PairingPrompt, Rect, ServerInfo, ServerViewStatus, ShellState, StopLocalResult } from "../shared/types.ts";
import type { Hello } from "../shared/discovery.ts";
import { fetchAttention } from "./attention.ts";
import { Discovery } from "./discovery.ts";
import { FakeLan, type LanBrowser } from "./lan.ts";
import { LiveViewCap } from "./live-cap.ts";
import { LocalFsf } from "./local-fsf.ts";
import { CredentialStore, credentialValue, type Credential, type Encryptor } from "./pairing/credentials.ts";
import { PAIRING_OFF, PairError } from "./pairing/errors.ts";
import { pinVerifyProc } from "./pairing/pin.ts";
import { PairingService } from "./pairing/service.ts";
import { endpointOf, pinnedRequest, type ObservedCertificate } from "./pairing/tls.ts";
import { probeFsf } from "./probe.ts";
import { DESKTOP_NAME } from "../shared/product-name.ts";
import type { SpeechService } from "./speech/service.ts";
import { CHECK_EVERY_MS, type Updater } from "./updater.ts";
import { requestOf, ServerUpdates } from "./server-update.ts";
import {
  SECURE_PREFERENCES,
  SERVER_PERMISSIONS,
  externalOpened,
  hardenServerContents,
  hardenSession,
  hardenShellContents,
} from "./security.ts";
import { directLoopbackServers, LOCAL_ID, ServerStore, loadOrigin, serverForPairing, type SavedServer } from "./server-store.ts";
import { parseConnect, SSH_DEFAULT_PORT, sshDisplay, type SshEndpoint } from "./ssh/args.ts";
import { sshConfigHosts } from "./ssh/config.ts";
import { railStatusOf, SshHosts } from "./ssh/hosts.ts";
import { SshSecrets } from "./ssh/secrets.ts";

export type DesktopOptions = {
  userData: string;
  localPort: number;
  /** The FSF port on an ssh server (3100 unless a test sets FSF_DESKTOP_SSH_REMOTE_PORT). */
  sshRemotePort?: number;
  maxLive: number;
  preload: string;
  /** The only preload server views get: it exposes window.fsfDesktop.speech (see preload/speech.ts). */
  speechPreload: string;
  speech: SpeechService;
  shellUrl: string;
  /** Encrypts remembered device keys (safeStorage; a test double under FSF_DESKTOP_E2E=1). */
  encryptor: Encryptor;
  platform: NodeJS.Platform;
  /** mDNS browser for `_fsf._tcp` (a fake in tests). */
  lan: LanBrowser;
  /** Tailscale peers running FSF; never rejects. */
  tailscale: () => Promise<DiscoveredServer[]>;
  /** How often servers you aren't looking at are asked whether an agent needs you. */
  attentionMs: number;
  updater: Updater;
  /** How often connected servers are asked whether a newer FSF exists (default 6 hours). */
  serverUpdateMs?: number;
  /** The sign-in helper ssh runs for an interactive run's prompts (resources/fsf-askpass or .cmd). */
  sshAskpassHelper?: string;
};

type LiveView = {
  view: WebContentsView;
  origin: string;
  painted: boolean;
  /** The current main-frame load failed (Chromium still "finishes" its error page). */
  failed: boolean;
};

const UNREACHABLE = (display: string) => `Couldn't reach ${display}. Check FSF is running there with \`fsf --remote\`.`;

export const partitionFor = (id: string) => `persist:server-${id}`;

/** What the open FSF password step needs to finish: the certificate the user was shown. */
type OpenPrompt = {
  info: PairingPrompt;
  origin: string;
  cert: ObservedCertificate;
  /** The fingerprint the server's plain hello announced. Never trusted; only words a failure. */
  announced: string | null;
  name: string;
  version: string | undefined;
};

const DEVICE_COOKIE = "fsf_device";

export class Desktop {
  readonly opts: DesktopOptions;
  readonly store: ServerStore;
  /** SSH servers: one tunnel each, and their connection status (ssh/hosts.ts). */
  readonly ssh: SshHosts;
  readonly local: LocalFsf;
  readonly creds: CredentialStore;
  readonly pairing = new PairingService();
  readonly serverUpdates: ServerUpdates;
  #serverUpdateTimer: NodeJS.Timeout | null = null;
  win: BrowserWindow | null = null;
  #cap: LiveViewCap;
  #views = new Map<string, LiveView>();
  #connected = new Set<string>();
  #status = new Map<string, { status: ServerViewStatus; error: string | null }>();
  #active: string | null = null;
  #viewport: Rect = { x: 0, y: 0, width: 0, height: 0 };
  #shellHidesView = false;
  #localTimer: NodeJS.Timeout | null = null;
  readonly discovery: Discovery;
  #attention = new Map<string, number>();
  #attentionTimer: NodeJS.Timeout | null = null;
  #prompt: OpenPrompt | null = null;
  #pairBusy = false;
  /** Servers whose certificate is not the pinned one. Cleared only by forgetting or a matching retry. */
  #certChanged = new Set<string>();
  /** The pinned fingerprint each paired partition's verify proc reads. */
  #pins = new Map<string, string>();
  #attempts = new Map<string, number>();
  #deviceChecks = new Map<string, number>();
  #sshAliases: readonly string[];

  constructor(opts: DesktopOptions) {
    this.opts = opts;
    this.#sshAliases = sshConfigHosts();
    this.store = new ServerStore(opts.userData);
    this.ssh = new SshHosts({
      store: this.store,
      secrets: new SshSecrets(path.join(opts.userData, "ssh"), opts.encryptor),
      onOnline: (id, activate) => this.#sshOnline(id, activate),
      onChange: (id) => this.#onSshChange(id),
      ...(opts.sshAskpassHelper
        ? { askpass: { helper: opts.sshAskpassHelper, dir: path.join(opts.userData, "ssh", "askpass"), platform: opts.platform } }
        : {}),
    });
    this.creds = new CredentialStore(opts.userData, opts.encryptor);
    this.creds.retainOnly(this.store.list().map((s) => s.id));
    this.serverUpdates = new ServerUpdates({
      onChange: () => this.push(),
      isLocal: (id) => id === LOCAL_ID,
      get: (id, path, init) => {
        const server = this.store.get(id);
        if (!server) return Promise.reject(new Error("Unknown server."));
        const ses = session.fromPartition(partitionFor(id));
        return requestOf((input, init2) => ses.fetch(String(input), init2), loadOrigin(server))(path, init);
      },
    });
    this.#cap = new LiveViewCap(opts.maxLive);
    this.local = new LocalFsf({
      port: opts.localPort,
      logDir: path.join(opts.userData, "logs"),
      onChange: () => this.push(),
    });
    this.discovery = new Discovery({
      lan: opts.lan,
      tailscale: opts.tailscale,
      onScan: () => this.#refreshLoopbackServers(),
      onChange: () => this.push(),
    });
    this.#registerIpc();
  }

  /* ---------------- window ---------------- */

  createWindow(): BrowserWindow {
    const { platform } = this.opts;
    const win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 720,
      minHeight: 480,
      show: false,
      title: DESKTOP_NAME,
      ...(platform === "darwin" ? { titleBarStyle: "hiddenInset" as const } : {}),
      ...(platform === "win32" ? { titleBarStyle: "hidden" as const, titleBarOverlay: true } : {}),
      webPreferences: { ...SECURE_PREFERENCES, preload: this.opts.preload },
    });
    this.win = win;
    hardenShellContents(win.webContents, () => this.opts.shellUrl);
    win.once("ready-to-show", () => win.show());
    win.on("closed", () => {
      for (const id of [...this.#views.keys()]) this.#destroyView(id);
      // Quit stops only the ssh processes this app started; the remote FSF keeps running.
      this.ssh.stopAll();
      this.win = null;
      if (this.#localTimer) clearInterval(this.#localTimer);
      if (this.#attentionTimer) clearInterval(this.#attentionTimer);
      if (this.#serverUpdateTimer) clearInterval(this.#serverUpdateTimer);
      this.serverUpdates.dispose();
      this.discovery.stop();
    });
    win.on("focus", () => {
      if (this.#active === null) void this.discovery.scan();
    });
    win.on("minimize", () => this.#syncDiscovery());
    win.on("restore", () => this.#syncDiscovery());
    win.on("show", () => this.#syncDiscovery());
    win.webContents.on("zoom-changed", () => this.#layout());
    void win.loadURL(this.opts.shellUrl);
    void this.local.refresh();
    this.#localTimer = setInterval(() => void this.local.refresh(), 5000);
    this.#attentionTimer = setInterval(() => void this.#pollAttention(), this.opts.attentionMs);
    this.#serverUpdateTimer = setInterval(() => void this.#checkServerUpdates(false), this.opts.serverUpdateMs ?? CHECK_EVERY_MS);
    this.#syncDiscovery();
    // Saved ssh servers on the rail reconnect now, without taking the view. The connect answers hello first,
    // so a server that is already running is not started again.
    for (const s of this.store.rail()) if (s.transport.kind === "ssh") void this.ssh.connect(s.id, { activate: false });
    return win;
  }

  /* ---------------- state ---------------- */

  #serverInfo(s: SavedServer): ServerInfo {
    const st = this.#status.get(s.id);
    const live = this.#views.has(s.id);
    // An ssh server with no tunnel is simply not connected yet: `offline` here means "no connection", not an error.
    const ssh = s.transport.kind === "ssh" ? (this.ssh.statusOf(s.id) ?? { state: "offline" as const }) : null;
    const shown = railStatusOf(ssh, { status: st?.status ?? (live ? "loading" : "online"), error: st?.error ?? null });
    return {
      id: s.id,
      name: s.id === LOCAL_ID ? "This computer" : s.name,
      url: loadOrigin(s),
      display:
        s.id === LOCAL_ID
          ? this.local.state.display
          : s.transport.kind === "ssh"
            ? sshDisplay(s.transport.target, s.transport.sshPort ?? SSH_DEFAULT_PORT)
            : displayOf(loadOrigin(s)),
      lastUsed: s.lastUsed,
      onRail: s.onRail,
      order: s.order,
      isLocal: s.id === LOCAL_ID,
      connected: this.#connected.has(s.id),
      monogram: monogramOf(s.id === LOCAL_ID ? "" : s.name, loadOrigin(s)),
      attention: this.#connected.has(s.id) && s.id !== this.#active ? (this.#attention.get(s.id) ?? 0) : 0,
      live,
      status: shown.status,
      error: shown.error,
      paired: this.creds.has(s.id),
      remembered: this.creds.isRemembered(s.id),
      certChanged: this.#certChanged.has(s.id),
      update: this.serverUpdates.info(s.id),
      sshStatus: ssh,
      ...(s.transport.kind === "ssh" ? { sshServer: true } : {}),
      ...(s.transport.kind === "ssh" && this.ssh.keyLineOf(s.id) ? { sshKeyLine: this.ssh.keyLineOf(s.id) ?? "" } : {}),
    };
  }

  state(): ShellState {
    const backend = this.creds.encryptor.backend;
    return {
      platform: this.opts.platform,
      active: this.#active,
      servers: this.store.list().map((s) => this.#serverInfo(s)),
      local: this.local.state,
      discovery: this.#discovered(),
      keyring: { backend, warning: backend === "basic_text" },
      prompt: this.#prompt?.info ?? null,
      maxLive: this.opts.maxLive,
      update: this.opts.updater.state,
      sshAliases: [...this.#sshAliases],
    };
  }

  /** Found servers that aren't saved, this computer or already listed under another group. */
  #discovered(): { network: DiscoveredServer[]; tailscale: DiscoveredServer[] } {
    const saved = this.store.list().map((s) => ({ origin: loadOrigin(s), name: s.id === LOCAL_ID ? "" : s.name, version: s.version }));
    return dedupeDiscovered({ saved, network: this.discovery.network, tailscale: this.discovery.tailscale }, (o) => this.#isThisComputer(o));
  }

  #isThisComputer(origin: string): boolean {
    try {
      const url = new URL(origin);
      if (Number(url.port || (url.protocol === "https:" ? 443 : 80)) !== this.opts.localPort) return false;
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (isLoopbackHost(host)) return true;
      return Object.values(networkInterfaces()).some((list) => list?.some((i) => i.address === host));
    } catch {
      return false;
    }
  }

  /** Discovery runs only while the connect screen shows (and the window isn't minimized). */
  #syncDiscovery(): void {
    const want = Boolean(this.win) && this.#active === null && !this.win?.isMinimized();
    if (want) this.discovery.start();
    else this.discovery.stop();
  }

  /** Saved servers on this computer's loopback (other local ports): learn their name and version. */
  async #refreshLoopbackServers(): Promise<void> {
    // Direct servers only (server-store.ts): an ssh server's loopback origin is its tunnel, never saved as a server.
    const loopback = directLoopbackServers(this.store.list());
    await Promise.all(
      loopback.map(async (s) => {
        const r = await probeFsf(loadOrigin(s), { timeoutMs: 1200 }).catch(() => null);
        if (r?.kind === "fsf" && r.hello?.version && r.hello.version !== s.version) {
          this.store.upsert({ name: s.name, transport: s.transport, version: r.hello.version });
          this.push();
        }
      }),
    );
  }

  /**
   * "An agent needs you" badges. Only servers you're connected to but not looking at are
   * asked (their own session, so FSF's sign-in cookie rides along), at most every
   * `attentionMs`. FSF's /api/bootstrap lists sessions with a pending approval.
   */
  async #pollAttention(): Promise<void> {
    const targets = [...this.#connected].filter((id) => id !== this.#active);
    let changed = false;
    for (const id of [...this.#attention.keys()])
      if (!targets.includes(id)) changed = this.#attention.delete(id) || changed;
    await Promise.all(
      targets.map(async (id) => {
        const server = this.store.get(id);
        if (!server) return;
        const count = await fetchAttention(loadOrigin(server),(input, init) => session.fromPartition(partitionFor(id)).fetch(String(input), init));
        if (!this.#connected.has(id) || id === this.#active) return;
        if ((this.#attention.get(id) ?? 0) !== count) {
          this.#attention.set(id, count);
          changed = true;
        }
      }),
    );
    if (changed) this.push();
  }

  /**
   * Ask connected servers whether a newer FSF exists: on connect and every 6 hours while automatic
   * checks are on, or now (`force`). `fresh`: the server asks the npm registry now instead of
   * answering from its last check; connecting does that, so a new release shows up right away.
   */
  async #checkServerUpdates(force: boolean, only?: string, fresh = force): Promise<void> {
    if (!force && !this.opts.updater.autoEnabled) return;
    const ids = only ? [only] : [...this.#connected];
    await Promise.all(ids.map((id) => this.serverUpdates.check(id, fresh)));
  }

  push(): void {
    const wc = this.win?.webContents;
    if (wc && !wc.isDestroyed()) wc.send(CH.state, this.state());
  }

  /* ---------------- views ---------------- */

  #setStatus(id: string, status: ServerViewStatus, error: string | null = null) {
    this.#status.set(id, { status, error });
    this.#applyVisibility();
    this.push();
  }

  #createView(server: SavedServer, loadUrl: string): LiveView {
    if (!this.win) throw new Error("no window");
    const partition = partitionFor(server.id);
    hardenSession(session.fromPartition(partition), SERVER_PERMISSIONS, { origin: () => this.#originOf(server.id) });
    const view = new WebContentsView({
      webPreferences: { ...SECURE_PREFERENCES, partition, backgroundThrottling: true, preload: this.opts.speechPreload },
    });
    const live: LiveView = { view, origin: loadOrigin(server), painted: false, failed: false };
    const wc = view.webContents;
    hardenServerContents(wc, loadOrigin(server));
    this.opts.speech.attach(wc, loadOrigin(server));
    wc.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) live.failed = false;
    });
    wc.on("did-start-loading", () => {
      if (!live.painted) this.#setStatus(server.id, "loading");
    });
    wc.on("did-finish-load", () => {
      if (live.failed) return;
      live.painted = true;
      this.#setStatus(server.id, "online");
      // Ask for a newer FSF only once the page loaded: never while the pin and sign-in are being set up.
      void this.#checkServerUpdates(false, server.id, true);
    });
    wc.on("did-fail-load", (_e, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: aborted by a newer navigation
      live.painted = false;
      live.failed = true;
      this.#setStatus(server.id, "offline", `${UNREACHABLE(this.#serverInfo(server).display)} (${description})`);
      void this.#recheckPin(server.id);
    });
    wc.on("render-process-gone", (_e, details) => {
      if (details.reason === "clean-exit") return;
      live.painted = false;
      this.#setStatus(server.id, "offline", `This server's page stopped (${details.reason}). Retry to reload it.`);
    });
    this.win.contentView.addChildView(view);
    view.setVisible(false);
    this.#views.set(server.id, live);
    this.#status.set(server.id, { status: "loading", error: null });
    this.#layout();
    void wc.loadURL(loadUrl).catch(() => undefined); // failures arrive as did-fail-load
    return live;
  }

  #destroyView(id: string) {
    const live = this.#views.get(id);
    if (!live) return;
    this.#views.delete(id);
    this.#cap.delete(id);
    this.#status.delete(id);
    try {
      this.win?.contentView.removeChildView(live.view);
    } catch {
      /* window already gone */
    }
    if (!live.view.webContents.isDestroyed()) live.view.webContents.close();
  }

  #layout() {
    const zoom = this.win && !this.win.webContents.isDestroyed() ? this.win.webContents.getZoomFactor() : 1;
    const r = this.#viewport;
    const bounds = {
      x: Math.round(r.x * zoom),
      y: Math.round(r.y * zoom),
      width: Math.round(r.width * zoom),
      height: Math.round(r.height * zoom),
    };
    for (const live of this.#views.values()) live.view.setBounds(bounds);
  }

  #applyVisibility() {
    this.#syncDiscovery();
    for (const [id, live] of this.#views) {
      const st = this.#status.get(id)?.status;
      const show = id === this.#active && !this.#shellHidesView && live.painted && st !== "offline";
      live.view.setVisible(show);
      if (!show) this.opts.speech.hidden(live.view.webContents);
    }
  }

  /* ---------------- paired servers ---------------- */

  /** Phase 1 servers load straight away; a paired server is checked (pin, device key) first. */
  #startView(server: SavedServer, loadUrl: string): void {
    const cred = this.creds.get(server.id);
    if (!cred) {
      this.#createView(server, loadUrl);
      return;
    }
    const attempt = (this.#attempts.get(server.id) ?? 0) + 1;
    this.#attempts.set(server.id, attempt);
    this.#certChanged.delete(server.id);
    this.#status.set(server.id, { status: "loading", error: null });
    void this.#preflight(server, cred, loadUrl, attempt);
  }

  #stale(id: string, attempt: number): boolean {
    return this.#attempts.get(id) !== attempt || !this.#connected.has(id) || this.#views.has(id);
  }

  async #preflight(server: SavedServer, cred: Credential, loadUrl: string, attempt: number): Promise<void> {
    const display = displayOf(cred.url);
    const check = await this.pairing.verify(cred);
    if (this.#stale(server.id, attempt)) return;
    if (check.kind === "unreachable") {
      this.#setStatus(server.id, "offline", UNREACHABLE(display));
      return;
    }
    if (check.kind === "changed") {
      this.#certChanged.add(server.id);
      this.#setStatus(server.id, "offline", null);
      return;
    }
    const device = await this.pairing.deviceStatus(cred, check.cert);
    if (this.#stale(server.id, attempt)) return;
    if (device === "revoked") {
      await this.#deviceRemoved(server.id);
      return;
    }
    try {
      await this.#installAuth(server.id, cred);
    } catch (error) {
      this.#setStatus(server.id, "offline", `Couldn't present this device's key (${(error as Error).message}).`);
      return;
    }
    if (this.#stale(server.id, attempt)) return;
    this.#createView(server, loadUrl);
  }

  /**
   * Pin the certificate and present the device key in this server's own partition. The
   * cookie is a session cookie (never written to Chromium's cookie file) and is set again
   * every time the server's view is created.
   */
  async #installAuth(id: string, cred: Credential): Promise<void> {
    const ses = session.fromPartition(partitionFor(id));
    hardenSession(ses, SERVER_PERMISSIONS, { origin: () => this.#originOf(id) });
    const { hostname } = endpointOf(cred.url);
    this.#pins.set(id, cred.fingerprint);
    ses.setCertificateVerifyProc(pinVerifyProc(hostname, () => this.#pins.get(id) ?? null));
    await ses.cookies.set({
      url: cred.url,
      name: DEVICE_COOKIE,
      value: credentialValue(cred),
      secure: true,
      httpOnly: true,
      sameSite: "strict",
    });
    // A page request the server refuses (401, or 403 for a request that is neither loopback nor
    // from a paired device) may mean this device was removed there. Ask it, with the key.
    ses.webRequest.onCompleted({ urls: [`${cred.url}/api/*`] }, (details) => {
      if ((details.statusCode === 401 || details.statusCode === 403) && !details.url.endsWith("/api/auth")) void this.#verifyDevice(id);
    });
  }

  /** The server refused a request that carried this device's key: has the device been removed? */
  async #verifyDevice(id: string): Promise<void> {
    const cred = this.creds.get(id);
    const now = Date.now();
    if (!cred || now - (this.#deviceChecks.get(id) ?? 0) < 3000) return;
    this.#deviceChecks.set(id, now);
    const check = await this.pairing.verify(cred);
    if (check.kind === "changed") {
      this.#markCertChanged(id);
      return;
    }
    if (check.kind !== "ok") return;
    if ((await this.pairing.deviceStatus(cred, check.cert)) === "revoked") await this.#deviceRemoved(id);
  }

  /** A load failed: if the certificate is no longer the pinned one, say so instead of "offline". */
  async #recheckPin(id: string): Promise<void> {
    const cred = this.creds.get(id);
    if (!cred) return;
    const check = await this.pairing.verify(cred);
    if (check.kind === "changed") this.#markCertChanged(id);
  }

  #markCertChanged(id: string) {
    if (!this.creds.has(id)) return;
    this.#certChanged.add(id);
    this.#destroyView(id);
    this.#status.set(id, { status: "offline", error: null });
    this.#applyVisibility();
    this.push();
  }

  /** The server no longer accepts this device: drop the key and ask for the password again. */
  async #deviceRemoved(id: string): Promise<void> {
    const server = this.store.get(id);
    if (!server) return;
    this.#dropPairing(id);
    await this.#clearPartition(id);
    this.#leave(id);
    this.#active = null;
    this.#applyVisibility();
    await this.#openPrompt({ serverId: id, name: server.name, origin: loadOrigin(server), announced: null, version: server.version, reason: "revoked" });
  }

  /** Read the certificate the server presents and open the password step with its fingerprint. */
  async #openPrompt(p: { serverId: string | null; name: string; origin: string; announced: string | null; version: string | undefined; reason: PairingPrompt["reason"] }): Promise<ConnectResult> {
    const display = displayOf(p.origin);
    let cert: ObservedCertificate;
    try {
      cert = await this.pairing.observe(p.origin);
    } catch {
      if (p.serverId) this.#status.set(p.serverId, { status: "offline", error: UNREACHABLE(display) });
      this.push();
      return { ok: false, kind: "unreachable", display, message: UNREACHABLE(display) };
    }
    this.#prompt = {
      info: { id: randomBytes(16).toString("hex"), serverId: p.serverId, name: p.name, display, fingerprint: shortFingerprint(cert.fingerprint), reason: p.reason },
      origin: p.origin,
      cert,
      announced: p.announced,
      name: p.name,
      version: p.version,
    };
    this.push();
    return { ok: false, kind: "password", display, message: "" };
  }

  /** The FSF password step: run the login against the certificate the user was shown. */
  async pair(promptId: string, password: string, remember: boolean): Promise<PairResult> {
    const p = this.#prompt;
    if (!p || p.info.id !== promptId) return { ok: false, kind: "expired", message: "That password step is closed. Connect to the server again." };
    if (this.#pairBusy) return { ok: false, kind: "server-error", message: "Still checking the last password." };
    this.#pairBusy = true;
    try {
      const { deviceId, key } = await this.pairing.pair({ origin: p.origin, cert: p.cert, password, announced: p.announced });
      if (this.#prompt !== p) return { ok: false, kind: "expired", message: "That password step was closed." };
      const server = this.#serverForPairing(p);
      const persisted = this.creds.save(server.id, { deviceId, key, fingerprint: p.cert.fingerprint, url: p.origin }, remember).persisted;
      this.#certChanged.delete(server.id);
      this.#prompt = null;
      this.openServer(server.id);
      return { ok: true, id: server.id, persisted };
    } catch (error) {
      if (error instanceof PairError)
        return { ok: false, kind: error.kind, message: error.message, ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}) };
      return { ok: false, kind: "server-error", message: "Pairing failed unexpectedly. Nothing was saved." };
    } finally {
      this.#pairBusy = false;
    }
  }

  /** The direct server this pairing is saved under. An ssh server is never rewritten as direct (server-store.ts). */
  #serverForPairing(p: OpenPrompt): SavedServer {
    const saved = serverForPairing(this.store, { serverId: p.info.serverId, name: p.name, origin: p.origin, ...(p.version ? { version: p.version } : {}) });
    this.store.markPaired(saved.id);
    return saved;
  }

  cancelPair(promptId: string): void {
    if (this.#prompt?.info.id !== promptId) return;
    this.#prompt = null;
    this.push();
  }

  /** "Forget and pair again" after a changed certificate. The old pin and key are deleted first. */
  async forgetAndPair(id: string): Promise<ConnectResult> {
    const server = this.store.get(id);
    if (!server) return { ok: false, kind: "invalid", message: "That server isn't saved any more." };
    // The certificate no longer matches the pin, so the server isn't asked to remove the device.
    this.#dropPairing(id);
    await this.#clearPartition(id);
    this.#leave(id);
    this.#active = null;
    this.#applyVisibility();
    this.push();
    let announced: string | null = null;
    try {
      const { hostname, port } = endpointOf(loadOrigin(server));
      const probe = await probeFsf(`http://${hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`, { timeoutMs: 1500 });
      if (probe.kind === "fsf") announced = probe.hello?.fingerprint ?? null;
    } catch {
      /* the hint is optional */
    }
    return this.#openPrompt({ serverId: id, name: server.name, origin: loadOrigin(server), announced, version: server.version, reason: "repair" });
  }

  /* ---------------- actions ---------------- */

  openServer(id: string, loadUrl?: string): void {
    if (id === LOCAL_ID) this.#ensureLocalServer();
    const server = this.store.get(id);
    if (!server) return;
    // An ssh server shows once its tunnel answers. Until then the stage says what is happening (or the error).
    if (server.transport.kind === "ssh" && !this.ssh.isOnline(id)) {
      this.#prompt = null;
      this.#active = id;
      this.#applyVisibility();
      // The person asked for this server (Sign in, Retry, or opening it): an interactive run.
      void this.ssh.connect(id, { activate: true, interactive: true });
      this.push();
      return;
    }
    // Paired before, but this run holds no key (not remembered, or the keyring was unavailable): ask again.
    if (server.viaPairing && !this.creds.has(id)) {
      this.#active = null;
      this.#applyVisibility();
      this.push();
      void this.#openPrompt({ serverId: id, name: server.name, origin: loadOrigin(server), announced: null, version: server.version, reason: "first" });
      return;
    }
    this.store.touch(id);
    this.#connected.add(id);
    this.#prompt = null;
    const live = this.#views.get(id);
    if (!live) this.#startView(server, loadUrl ?? `${loadOrigin(server)}/`);
    else if (loadUrl) void live.view.webContents.loadURL(loadUrl).catch(() => undefined);
    for (const evicted of this.#cap.touch(id)) if (evicted !== id) this.#destroyView(evicted);
    this.#active = id;
    this.#applyVisibility();
    this.push();
  }

  home(): void {
    this.#active = null;
    this.#applyVisibility();
    this.push();
  }

  #leave(id: string) {
    this.ssh.stop(id);
    this.#connected.delete(id);
    this.serverUpdates.forget(id);
    this.#status.delete(id);
    this.#attempts.delete(id);
    this.#destroyView(id);
    if (this.#active === id) {
      const next = this.#cap.list().reverse().find((x) => this.#connected.has(x));
      this.#active = next ?? null;
    }
  }

  disconnect(id: string): void {
    this.#leave(id);
    this.#applyVisibility();
    this.push();
  }

  async removeFromRail(id: string): Promise<void> {
    // An ssh server is removed, not kept on the rail: its entry, tunnel and port go. Its key and password stay.
    if (this.store.get(id)?.transport.kind === "ssh") return this.#dropSsh(id, false);
    this.#leave(id);
    this.store.setOnRail(id, false);
    this.#applyVisibility();
    this.push();
  }

  async removeSaved(id: string): Promise<void> {
    // An ssh server goes the same way as Remove from rail: its key and password stay (Phase 7).
    if (this.store.get(id)?.transport.kind === "ssh") return this.#dropSsh(id, false);
    this.#leave(id);
    this.store.remove(id);
    this.#dropPairing(id);
    await session.fromPartition(partitionFor(id)).clearStorageData().catch(() => undefined);
    this.#applyVisibility();
    this.push();
  }

  /** Remove from rail or Forget for an ssh server (Phase 7): the tunnel stops, the entry and its port go, the web session is cleared. */
  async #dropSsh(id: string, forget: boolean): Promise<void> {
    this.#leave(id);
    this.#dropPairing(id);
    await this.ssh.remove(id, { forget, clearPartition: () => this.#clearPartition(id) });
    this.#applyVisibility();
    this.push();
  }

  /**
   * Forget this device. A paired server: ask it to remove this device first, if it is reachable
   * with the pinned certificate, then delete the key and the pin here. Either way the
   * partition's cookies and site data go (FSF's sign-in link cookie lives there too).
   */
  async forget(id: string): Promise<ForgetResult> {
    const server = this.store.get(id);
    if (!server) return { paired: false, server: "n/a" };
    // An ssh server: its connection and entry go, with the remembered password and FSF's key files for its address. The remote box is never contacted.
    if (server.transport.kind === "ssh") {
      await this.#dropSsh(id, true);
      return { paired: false, server: "n/a" };
    }
    const cred = this.creds.get(id);
    let remote: ForgetResult["server"] = "n/a";
    if (cred) remote = await this.pairing.removeDevice(cred);
    this.#dropPairing(id);
    await this.#clearPartition(id);
    if (cred) {
      this.#leave(id);
      this.#applyVisibility();
    } else {
      const live = this.#views.get(id);
      if (live) {
        live.painted = false;
        void live.view.webContents.loadURL(`${live.origin}/`).catch(() => undefined);
      }
    }
    this.push();
    return { paired: Boolean(cred), server: remote };
  }

  async #clearPartition(id: string): Promise<void> {
    const ses = session.fromPartition(partitionFor(id));
    await ses.clearStorageData().catch(() => undefined);
    await ses.clearAuthCache().catch(() => undefined);
    await ses.closeAllConnections().catch(() => undefined);
  }

  /** Delete the key, the pin and every in-memory trace of them. */
  #dropPairing(id: string) {
    this.creds.forget(id);
    this.#pins.delete(id);
    this.#certChanged.delete(id);
    this.#attempts.delete(id);
    if (this.#prompt?.info.serverId === id) this.#prompt = null;
  }

  retry(id: string): void {
    const server = this.store.get(id);
    // An ssh server that is not up starts its connection again (openServer does that).
    if (server?.transport.kind === "ssh" && !this.ssh.isOnline(id)) return this.openServer(id);
    const live = this.#views.get(id);
    if (!live) return this.openServer(id);
    live.painted = false;
    this.#setStatus(id, "loading");
    void live.view.webContents.loadURL(`${live.origin}/`).catch(() => undefined);
  }

  #ensureLocalServer(): SavedServer {
    return this.store.upsert({ id: LOCAL_ID, name: "This computer", transport: { kind: "direct", origin: this.local.origin } });
  }

  /** The origin a saved server loads from, or undefined once it is no longer saved. */
  #originOf(id: string): string | undefined {
    const server = this.store.get(id);
    return server && loadOrigin(server);
  }

  /** The tunnel answers hello: the server loads through it. An existing view is reloaded, not replaced. */
  #sshOnline(id: string, activate: boolean): void {
    const server = this.store.get(id);
    if (!server || !this.win) return;
    this.#connected.add(id);
    const live = this.#views.get(id);
    if (live) {
      const origin = loadOrigin(server);
      if (live.origin !== origin) {
        this.#destroyView(id);
        this.#startView(server, `${origin}/`);
      } else this.retry(id);
    } else this.#startView(server, `${loadOrigin(server)}/`);
    for (const evicted of this.#cap.touch(id)) if (evicted !== id) this.#destroyView(evicted);
    if (activate) this.#active = id;
    this.#applyVisibility();
    this.push();
  }

  /** A tunnel's status changed. A view its tunnel no longer reaches is hidden; the rail is told either way. */
  #onSshChange(id: string): void {
    const ssh = this.ssh.statusOf(id);
    if (ssh && (ssh.state === "reconnecting" || ssh.state === "error") && this.#views.has(id)) {
      const shown = railStatusOf(ssh, { status: "online", error: null });
      this.#setStatus(id, shown.status, shown.error);
      return;
    }
    this.push();
  }

  /** An address typed as `user@host` or a bare name: a saved ssh server, connected in the background. */
  async #connectSsh(endpoint: SshEndpoint): Promise<ConnectResult> {
    let id: string;
    try {
      id = await this.ssh.addTarget(endpoint.target, this.opts.sshRemotePort ?? FSF_PORT, endpoint.port ?? SSH_DEFAULT_PORT, endpoint.useSshConfig ?? false);
    } catch (error) {
      // No free local port (every one in 3200 to 3399 is taken): say so, as the address bar shows any error.
      return { ok: false, kind: "invalid", message: error instanceof Error ? error.message : String(error) };
    }
    this.store.touch(id);
    // Already up: show it. Otherwise the address bar shows the progress, and the server opens when it answers.
    if (this.ssh.isOnline(id)) {
      this.openServer(id);
      return { ok: true, id };
    }
    this.#prompt = null;
    void this.ssh.connect(id, { activate: true, interactive: true });
    this.push();
    return { ok: true, id };
  }

  async connectAddress(text: string): Promise<ConnectResult> {
    const connect = parseConnect(text, this.#sshAliases);
    if (!connect.ok) return { ok: false, kind: "invalid", message: connect.error };
    if (connect.kind === "ssh") return this.#connectSsh(connect.endpoint);
    const parsed = parseAddress(text, this.opts.localPort);
    if (!parsed.ok) return { ok: false, kind: "invalid", message: parsed.error };
    const url = new URL(parsed.origin);
    if (isLoopbackHost(parsed.hostname) && Number(url.port) === this.opts.localPort && url.protocol === "http:") {
      const st = await this.local.refresh();
      if (st.status !== "running")
        return {
          ok: false,
          kind: "local-stopped",
          display: parsed.display,
          message: `Nothing is running on \`${this.local.state.display}\`. Start FSF on this computer first.`,
        };
      this.#ensureLocalServer();
      this.openServer(LOCAL_ID, parsed.hasToken ? parsed.loadUrl.replace(parsed.origin, this.local.origin) : undefined);
      return { ok: true, id: LOCAL_ID };
    }
    let result = await probeFsf(parsed.origin);
    // A self-signed FSF typed as https://…: read its certificate, then ask it hello over that pin.
    if (result.kind === "unreachable" && parsed.origin.startsWith("https:") && /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(result.reason))
      result = (await this.#probeSelfSigned(parsed.origin)) ?? result;
    if (result.kind === "unreachable")
      return { ok: false, kind: "unreachable", display: parsed.display, message: UNREACHABLE(parsed.display) };
    if (result.kind === "not-fsf")
      return {
        ok: false,
        kind: "not-fsf",
        display: parsed.display,
        message:
          result.status === 200
            ? `${parsed.display} answered, but it isn't FSF${result.title ? ` (its page is “${result.title}”)` : ""}.`
            : `${parsed.display} answered with HTTP ${result.status}, not FSF's page.`,
      };
    const hello = result.hello;
    // An FSF that answers TLS on its port, and has a password or is already paired, is paired
    // with, not signed into with a token. Everything else keeps the Phase 1 token sign-in.
    if (hello?.tls) {
      const tlsOrigin = parsed.origin.startsWith("https:") ? parsed.origin : `https://${new URL(parsed.origin).host}`;
      const known = this.store.findByUrl(tlsOrigin) ?? this.store.findByUrl(parsed.origin);
      if (known && this.creds.has(known.id)) {
        this.openServer(known.id);
        return { ok: true, id: known.id };
      }
      if (hello.pairing)
        return this.#openPrompt({
          serverId: known?.id ?? null,
          name: this.#nameFor(hello, parsed, tlsOrigin),
          origin: tlsOrigin,
          announced: hello.fingerprint ?? null,
          version: hello.version || undefined,
          reason: "first",
        });
      // It was paired before and now has no password: say so instead of falling back to a token.
      if (known?.viaPairing) return { ok: false, kind: "pairing-off", display: parsed.display, message: PAIRING_OFF };
    }
    // Two servers on one host (different ports) get the port in their name.
    const server = this.store.upsert({
      name: this.#nameFor(hello, parsed, parsed.origin),
      transport: { kind: "direct", origin: parsed.origin },
      ...(hello?.version ? { version: hello.version } : {}),
    });
    const needsLoad = parsed.loadUrl !== `${parsed.origin}/`;
    this.openServer(server.id, needsLoad ? parsed.loadUrl : undefined);
    return { ok: true, id: server.id };
  }

  #nameFor(hello: Hello | null, parsed: ParsedAddress, origin: string): string {
    const baseName = hello?.name || parsed.name;
    const clash = this.store.list().some((s) => s.name === baseName && loadOrigin(s) !== origin);
    return !clash ? baseName : hello?.name ? `${baseName} (${parsed.display})` : parsed.display;
  }

  async #probeSelfSigned(origin: string): Promise<Awaited<ReturnType<typeof probeFsf>> | null> {
    try {
      const cert = await this.pairing.observe(origin);
      const res = await pinnedRequest(origin, cert, { method: "GET", path: "/api/hello" });
      const hello = res.status === 200 ? parseHello(JSON.parse(res.body)) : null;
      return hello ? { kind: "fsf", title: "", hello } : null;
    } catch {
      return null;
    }
  }

  async startLocal(useNpx: boolean): Promise<void> {
    const before = this.local.state.status;
    const st = await this.local.start({ useNpx });
    // FSF was already answering: connect to it instead of starting a second one.
    if (st.status === "running" && !st.owned && before !== "starting") {
      this.#ensureLocalServer();
      this.openServer(LOCAL_ID);
    }
  }

  /** Stop on "This computer": whoever started FSF (local-fsf.ts stopAny). */
  async stopLocal(force = false): Promise<StopLocalResult> {
    return this.local.stopAny({ force });
  }

  /** "Update FSF on This computer" for an npx FSF: stop it, start `npx …@latest`, reload its view. */
  async #updateLocalNpx(force: boolean): Promise<StopLocalResult> {
    return this.serverUpdates.restartNpx(LOCAL_ID, async () => {
      const stopped = await this.local.stopAny({ force });
      if (!stopped.ok) return stopped.kind === "busy" ? { ok: false, working: stopped.working, error: stopped.message } : { ok: false, error: stopped.message };
      const st = await this.local.start({ useNpx: true });
      if (st.status !== "running") return { ok: false, error: st.error ?? "FSF didn't start again." };
      const found = await probeFsf(this.local.origin);
      if (this.#views.has(LOCAL_ID)) this.retry(LOCAL_ID);
      return { ok: true, version: found.kind === "fsf" ? (found.hello?.version ?? null) : null };
    });
  }

  async snapshot(): Promise<string | null> {
    const live = this.#active ? this.#views.get(this.#active) : undefined;
    if (!live || !live.painted) return null;
    const image = await live.view.webContents.capturePage();
    return image.isEmpty() ? null : image.toDataURL();
  }

  /* ---------------- IPC ---------------- */

  #fromShell(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const wc = this.win?.webContents;
    if (!wc || event.sender !== wc) return false;
    const frame = event.senderFrame;
    if (!frame || frame !== wc.mainFrame) return false;
    return sameOrigin(frame.url, this.opts.shellUrl);
  }

  #registerIpc() {
    const handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
      ipcMain.handle(channel, (event, ...args) => {
        if (!this.#fromShell(event)) throw new Error("Refused: not the FSF Desktop shell.");
        return fn(...args);
      });
    const on = (channel: string, fn: (...args: unknown[]) => void) =>
      ipcMain.on(channel, (event, ...args) => {
        if (this.#fromShell(event)) fn(...args);
      });
    const withId = (fn: (id: string) => unknown) => (id: unknown) => {
      if (!isServerId(id)) throw new Error("Invalid server id.");
      return fn(id);
    };
    handle(CH.getState, () => this.state());
    handle(CH.connectAddress, (text) => {
      if (!isAddressText(text)) throw new Error("Invalid address.");
      return this.connectAddress(text);
    });
    handle(CH.open, withId((id) => this.openServer(id)));
    handle(CH.home, () => this.home());
    handle(CH.retry, withId((id) => this.retry(id)));
    handle(CH.disconnect, withId((id) => this.disconnect(id)));
    handle(CH.forget, withId((id) => this.forget(id)));
    handle(CH.pair, (promptId, password, remember) => {
      if (!isPromptId(promptId) || !isPassword(password) || !isBoolean(remember)) throw new Error("Invalid pairing request.");
      return this.pair(promptId, password, remember);
    });
    handle(CH.cancelPair, (promptId) => {
      if (!isPromptId(promptId)) throw new Error("Invalid pairing request.");
      this.cancelPair(promptId);
    });
    handle(CH.forgetAndPair, withId((id) => this.forgetAndPair(id)));
    handle(CH.removeFromRail, withId((id) => this.removeFromRail(id)));
    handle(CH.removeSaved, withId((id) => this.removeSaved(id)));
    handle(CH.sshAnswer, (id, install) => {
      if (!isServerId(id) || !isBoolean(install)) throw new Error("Invalid request.");
      return this.ssh.answer(id, install);
    });
    handle(CH.sshAsk, (promptId, answer, remember) => {
      if (!isPromptId(promptId) || !isSignInAnswer(answer) || !isBoolean(remember)) throw new Error("Invalid sign-in answer.");
      return this.ssh.answerAsk(promptId, answer, remember);
    });
    handle(CH.sshKeySetup, withId((id) => this.ssh.setUpKey(id)));
    handle(CH.startLocal, (useNpx) => {
      if (!isBoolean(useNpx)) throw new Error("Invalid flag.");
      return this.startLocal(useNpx);
    });
    handle(CH.stopLocal, (force) => {
      if (!isBoolean(force)) throw new Error("Invalid flag.");
      return this.stopLocal(force);
    });
    handle(CH.snapshot, () => this.snapshot());
    handle(CH.setAutoUpdate, (enabled) => {
      if (!isBoolean(enabled)) throw new Error("Invalid flag.");
      return this.opts.updater.setEnabled(enabled);
    });
    handle(CH.checkUpdate, () => this.opts.updater.check());
    handle(CH.confirmUpdateSource, (host) => (typeof host === "string" ? this.opts.updater.confirmSource(host) : undefined));
    handle(CH.downloadUpdate, () => this.opts.updater.download());
    handle(CH.installUpdate, () => this.opts.updater.install());
    handle(CH.checkServerUpdates, async () => {
      await this.opts.updater.check();
      await this.#checkServerUpdates(true);
    });
    handle(CH.updateChoice, async (id, choice) => {
      if (!isServerId(id) || !isUpdateChoice(choice) || !this.#connected.has(id)) return { ok: false, error: "Invalid request." };
      return this.serverUpdates.choose(id, choice);
    });
    handle(CH.serverAgents, async (id) => (isServerId(id) && this.#connected.has(id) ? this.serverUpdates.agents(id) : { ok: false, error: "Invalid request." }));
    handle(CH.serverModels, async (id, agentId) =>
      isServerId(id) && this.#connected.has(id) && typeof agentId === "string" && /^[\w.-]{1,64}$/.test(agentId)
        ? this.serverUpdates.models(id, agentId)
        : { ok: false, error: "Invalid request." },
    );
    handle(CH.updateServer, (id, force) => {
      if (!isServerId(id) || !isBoolean(force)) throw new Error("Invalid request.");
      if (!this.#connected.has(id)) return;
      if (id === LOCAL_ID && this.serverUpdates.info(id)?.npx) return this.#updateLocalNpx(force);
      return this.serverUpdates.start(id);
    });
    on(CH.setViewport, (rect) => {
      if (!isRect(rect)) return;
      this.#viewport = rect;
      this.#layout();
    });
    on(CH.setViewHidden, (hidden) => {
      if (!isBoolean(hidden)) return;
      this.#shellHidesView = hidden;
      this.#applyVisibility();
    });
    on(CH.titleBarColors, (colors) => {
      if (this.opts.platform !== "win32" || !this.win || !colors || typeof colors !== "object") return;
      const { color, symbolColor } = colors as Record<string, unknown>;
      if (!isRgbColor(color) || !isRgbColor(symbolColor)) return;
      const height = Math.max(1, Math.round(this.#viewport.y * this.win.webContents.getZoomFactor())) || undefined;
      this.win.setTitleBarOverlay({ color, symbolColor, ...(height ? { height } : {}) });
    });
  }

  /* ---------------- test introspection (FSF_DESKTOP_E2E=1 only) ---------------- */

  testApi() {
    return {
      state: () => this.state(),
      views: () =>
        [...this.#views.entries()].map(([id, live]) => ({
          id,
          visible: live.view.getVisible(),
          url: live.view.webContents.getURL(),
          bounds: live.view.getBounds(),
          painted: live.painted,
        })),
      liveOrder: () => this.#cap.list(),
      /** What the fake recognizer heard (FSF_DESKTOP_SPEECH_ENGINE=fake). */
      speechSessions: () => this.opts.speech.fake?.sessions ?? [],
      externalOpened: () => externalOpened(),
      serversFile: () => this.store.file,
      credentialsFile: () => this.creds.file,
      /** What this run holds for a server (no key bytes: only whether, and what is pinned). */
      pairingOf: (id: string) => {
        const c = this.creds.get(id);
        return { paired: Boolean(c), remembered: this.creds.isRemembered(id), fingerprint: c?.fingerprint ?? null, url: c?.url ?? null, deviceId: c?.deviceId ?? null };
      },
      /** A request through the server's partition (its pin and cookies apply), as a page's would be. */
      partitionFetch: async (id: string, url: string) => {
        try {
          const res = await session.fromPartition(partitionFor(id)).fetch(url);
          return { ok: true as const, status: res.status };
        } catch (error) {
          return { ok: false as const, error: (error as Error).message };
        }
      },
      /** Pretend the server was paired under another certificate (memory only); the next open must notice. */
      repin: (id: string, fingerprint: string) => {
        const c = this.creds.get(id);
        if (c) this.creds.save(id, { ...c, fingerprint }, false);
      },
      removeDeviceCookie: async (id: string, origin: string) => {
        await session.fromPartition(partitionFor(id)).cookies.remove(origin, DEVICE_COOKIE);
      },
      cookiesOf: async (id: string) =>
        (await session.fromPartition(partitionFor(id)).cookies.get({})).map((c) => ({ name: c.name, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite, session: c.session, expirationDate: c.expirationDate ?? null })),
      discovery: () => ({ running: this.discovery.running, ...this.#discovered() }),
      scanDiscovery: () => this.discovery.scan(),
      pollAttention: () => this.#pollAttention(),
      checkServerUpdates: (force: boolean) => this.#checkServerUpdates(force),
      installCalls: () => (globalThis as Record<string, unknown>)["__fsfInstallCalls"] ?? 0,
      /** Env-gated fake mDNS: announce / withdraw an FSF advertisement, or break the browser. */
      lan: {
        up: (s: { key: string; name: string; host: string; port: number; addresses: string[] }) => this.opts.lan instanceof FakeLan && this.opts.lan.up(s),
        down: (key: string) => this.opts.lan instanceof FakeLan && this.opts.lan.down(key),
        fail: (message: string) => this.opts.lan instanceof FakeLan && this.opts.lan.fail(new Error(message)),
        starts: () => (this.opts.lan instanceof FakeLan ? this.opts.lan.starts : -1),
        stops: () => (this.opts.lan instanceof FakeLan ? this.opts.lan.stops : -1),
      },
      /** Back to a clean slate: no views, no saved servers, Home. */
      reset: async () => {
        this.ssh.stopAll();
        await this.local.stop();
        for (const id of [...this.#views.keys()]) this.#destroyView(id);
        this.#connected.clear();
        this.#status.clear();
        this.#active = null;
        this.#attention.clear();
        this.#prompt = null;
        this.#certChanged.clear();
        this.#pins.clear();
        this.#syncDiscovery();
        for (const s of this.store.list()) {
          this.store.remove(s.id);
          this.creds.forget(s.id);
          await session.fromPartition(partitionFor(s.id)).clearStorageData().catch(() => undefined);
        }
        this.push();
      },
    };
  }
}
