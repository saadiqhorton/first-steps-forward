// State the main process pushes to the shell renderer, and the API the preload exposes.

/**
 * How a saved server is reached. `direct`: its origin is loaded as it is. `ssh`: FSF runs on
 * `target` over the system ssh and is loaded through a tunnel on `localPort` (127.0.0.1). `sshPort` is
 * the explicit ssh port (`-p`); `useSshConfig` leaves port selection to OpenSSH's Host settings. A saved
 * entry without `sshPort` reads as 22 when `useSshConfig` is absent (server-store.ts normalizes it on load).
 */
export type ServerTransport =
  | { kind: "direct"; origin: string }
  | { kind: "ssh"; target: string; sshPort?: number; useSshConfig?: true; remotePort: number; localPort: number };

export type ServerViewStatus = "loading" | "online" | "offline";

/** Where an ssh server's connection is (tunnel.ts TunnelState). */
export type SshState = "connecting" | "installing" | "starting" | "online" | "reconnecting" | "offline" | "error";

/**
 * A sign-in prompt ssh has open for an ssh server (Phase 5). `promptId` is what the answer is sent back
 * with. `text` is ssh's own prompt, verbatim. `masked`: type it as a secret. A host key is `yes`/`no`.
 */
export type SshAsk = {
  promptId: string;
  kind: "password" | "passphrase" | "other" | "hostkey";
  text: string;
  masked: boolean;
  /** A typed password may be remembered on this computer (the keyring keeps it encrypted). */
  canRemember: boolean;
  /** Why it can't be remembered, shown with the disabled box. */
  rememberNote?: string;
  host?: string;
  fingerprint?: string;
};

/** The result of key sign-in setup: the server added FSF's key (or already had it), or why it could not. */
export type KeySetupResult = { ok: true; result: "added" | "present" } | { ok: false; message: string };

/** An ssh server's connection, as the rail and the address bar show it. `install`: the question to answer. */
export type SshServerStatus = {
  state: SshState;
  install?: { title: string; body: string };
  /** A sign-in prompt waiting for the person's answer. */
  ask?: SshAsk;
  /** Set while `reconnecting`: ms until the next attempt. */
  retryInMs?: number;
  /** The failure, in FSF Desktop's words; `detail` is the ssh or npm line it came from. */
  error?: { message: string; detail?: string };
  /** An unattended reconnect was refused for a credential: the rail offers Sign in (nothing retries by itself). */
  signIn?: boolean;
  /** Online after a password sign-in, with no key yet: the Desktop offers key sign-in setup. */
  keyOffer?: boolean;
};

export type ServerInfo = {
  id: string;
  name: string;
  /** Saved origin, never a token. */
  url: string;
  display: string;
  lastUsed: string | null;
  onRail: boolean;
  order: number;
  isLocal: boolean;
  /** In a session (on the rail and not disconnected). May be unloaded by the live-view cap. */
  connected: boolean;
  /** Has a live view right now. */
  live: boolean;
  status: ServerViewStatus;
  /** Why the last load failed, in FSF Desktop's words. */
  error: string | null;
  /** The rail monogram: a letter or "#" plus a number, never a bare digit. */
  monogram: string;
  /** Updating this FSF from here (its own /api/update); null when there is nothing to say. */
  update: ServerUpdateInfo | null;
  /** Agents waiting for you on this server (0 when unknown, signed out or in view). */
  attention: number;
  /** Paired with the FSF password: this app holds a device key for it (this run or remembered). */
  paired: boolean;
  /** The device key is saved on this computer (survives a restart). */
  remembered: boolean;
  /** Its certificate is no longer the one pinned when it was paired. Never auto-accepted. */
  certChanged: boolean;
  /** An ssh server's connection (null for a direct server). */
  sshStatus: SshServerStatus | null;
  /** An ssh server. Forget removes its saved password and FSF's key files on this computer. */
  sshServer?: boolean;
  /** The key line FSF added on that server, once key sign-in is set up. Forget asks you to remove it there by hand. */
  sshKeyLine?: string;
};

/** One kept Customize change that could not be re-applied onto the new FSF. */
export type ServerUpdateChange = {
  id: string;
  title: string;
  /** Customize's own reason, e.g. a conflict, or the fix session that could not start. */
  reason: string | null;
  /** The agent and model the last try used (or, before any retry, the change's own agent). */
  agentId: string | null;
  model: string | null;
};

/** What FSF Desktop knows about updating one server's FSF. */
export type ServerUpdateInfo = {
  /** What is newer: a version, or "3 new commits" for a source checkout. Null when nothing is. */
  available: string | null;
  /** Why it can't update (a dirty checkout, an npx run, an old FSF), in its words; else null. */
  note: string | null;
  phase: "idle" | "updating" | "reconnecting" | "installed" | "done" | "failed" | "needs-you";
  target: string | null;
  /** An npx FSF on this computer: the update is stopping it and starting `npx …@latest`. */
  npx?: true;
  /** The progress line, "Updated to 0.1.18" or the failure. */
  message: string | null;
  /** Customize could not re-apply kept changes onto the new version: the choices are the person's. */
  needsYou: { from: string; to: string; changes: ServerUpdateChange[] } | null;
};

/** An agent harness a server can run, for choosing who retries a change. */
export type ServerAgent = { id: string; name: string; ready: boolean; reason: string | null };
export type ServerModels = { models: { id: string; label: string }[]; hint: string | null };

/** The choices when an update needs you: Customize's own (retry, skip, stay). */
export type UpdateChoice =
  | { action: "retry"; changeId: string; agentId?: string; model?: string }
  | { action: "skip"; changeId: string }
  | { action: "stay" };

export type Answer<T> = ({ ok: true } & T) | { ok: false; error: string };

/** The FSF password step: opened by the main process, drawn inline on the connect screen. */
export type PairingPrompt = {
  /** Names this step; every IPC call about it must carry it. */
  id: string;
  serverId: string | null;
  name: string;
  display: string;
  /** First 8 groups of 4 hex of the certificate this app saw, to compare with Settings → Devices. */
  fingerprint: string;
  /** first: new server. revoked: the server dropped this device. repair: forgotten after a changed certificate. */
  reason: "first" | "revoked" | "repair";
};

/** A server found on the network or on Tailscale and confirmed with FSF's own hello. */
export type DiscoveredServer = {
  /** Its origin; also its identity in the list. */
  origin: string;
  name: string;
  version: string;
  /** Short form for the UI. */
  display: string;
};

export type Discovery = {
  network: DiscoveredServer[];
  tailscale: DiscoveredServer[];
};

export type LocalStatus = "checking" | "stopped" | "starting" | "running" | "missing" | "failed";

export type LocalState = {
  port: number;
  display: string;
  status: LocalStatus;
  /** This app instance started the running FSF (stopping it kills that process; any other FSF is asked to stop). */
  owned: boolean;
  via: "fsf" | "npx" | null;
  /** Last ~200 lines of FSF's output (ANSI removed), live while this app owns the FSF. */
  log: string[];
  /** here: from the FSF this app started. earlier: the log file of one it started before; it may not be the one running now. */
  logFrom: "here" | "earlier";
  error: string | null;
};

/** Stop on "This computer". `busy`: agents are working; ask, then stop again with `force`. */
export type StopLocalResult =
  | { ok: true }
  | { ok: false; kind: "busy"; working: number; message: string }
  | { ok: false; kind: "failed"; message: string };

export type UpdateStatus = "idle" | "checking" | "uptodate" | "available" | "downloading" | "ready" | "error" | "no-source" | "confirm";

/** FSF Desktop's own update. `supported: false` means this install can't update itself (see `reason`). */
export type UpdateState = {
  /** This app's version. */
  version: string;
  supported: boolean;
  reason: string | null;
  /** Automatic checks (at start, then every 6 hours). On unless switched off. */
  enabled: boolean;
  status: UpdateStatus;
  available: string | null;
  /** Release notes of the available version, as plain text. */
  notes: string | null;
  progress: number;
  error: string | null;
  /** Where updates come from, for display; null when no source is configured. */
  source: string | null;
  /** Set when updates would come from a feed that isn't the built-in one: the host to confirm (once) before any check or download. */
  feedHost: string | null;
  /** When the last check finished (ISO), or null. */
  lastChecked: string | null;
};

export type ShellState = {
  platform: string;
  /** null = Home (the connect screen). */
  active: string | null;
  servers: ServerInfo[];
  local: LocalState;
  /** Found servers not already saved. Empty groups are hidden. */
  discovery: Discovery;
  /** Linux only: safeStorage backend; "basic_text" means no system keyring. */
  keyring: { backend: string; warning: boolean };
  /** The open FSF password step, if any. */
  prompt: PairingPrompt | null;
  maxLive: number;
  update: UpdateState;
  /** Host names in ~/.ssh/config. The connect screen lists them; only these bare names connect over SSH. */
  sshAliases: string[];
};

export type ConnectResult =
  | { ok: true; id: string }
  /** The server needs the FSF password: the step is in `ShellState.prompt`. */
  | { ok: false; kind: "password"; message: string; display?: string }
  | { ok: false; kind: "invalid" | "unreachable" | "not-fsf" | "local-stopped" | "pairing-off"; message: string; display?: string };

export type PairResult =
  | { ok: true; id: string; /** Written to this computer's keyring (false: this run only). */ persisted: boolean }
  | { ok: false; kind: "wrong-password" | "rate-limit" | "pairing-off" | "mismatch" | "unreachable" | "server-error" | "expired"; message: string; retryAfter?: number };

/** What "Forget this device" did on the server. n/a: this server was never paired. */
export type ForgetResult = { paired: boolean; server: "removed" | "unreachable" | "changed" | "refused" | "n/a" };

export type Rect = { x: number; y: number; width: number; height: number };

export type ShellApi = {
  getState(): Promise<ShellState>;
  onState(listener: (state: ShellState) => void): () => void;
  connectAddress(address: string): Promise<ConnectResult>;
  open(id: string): Promise<void>;
  home(): Promise<void>;
  retry(id: string): Promise<void>;
  disconnect(id: string): Promise<void>;
  forget(id: string): Promise<ForgetResult>;
  /** Send the FSF password for the open step. */
  pair(promptId: string, password: string, remember: boolean): Promise<PairResult>;
  cancelPair(promptId: string): Promise<void>;
  /** After a changed certificate: forget this server's pin and key, then open the password step. */
  forgetAndPair(id: string): Promise<ConnectResult>;
  removeFromRail(id: string): Promise<void>;
  removeSaved(id: string): Promise<void>;
  /** The answer to an ssh server's install question: install FSF there, or skip (nothing starts). */
  sshAnswer(id: string, install: boolean): Promise<boolean>;
  /** The answer to a sign-in prompt (`answer` null is Cancel; a host key's Cancel is `no`). `remember`: keep a typed password. */
  sshAskAnswer(promptId: string, answer: string | null, remember?: boolean): Promise<boolean>;
  /** Key sign-in setup for an online ssh server: makes FSF's key and adds its line on the server. */
  sshKeySetup(id: string): Promise<KeySetupResult>;
  startLocal(useNpx: boolean): Promise<void>;
  /** Stop FSF on this computer, whoever started it. `force`: even while agents are working. */
  stopLocal(force?: boolean): Promise<StopLocalResult>;
  setViewport(rect: Rect): void;
  /** Freeze the active server view as an image so shell menus can draw over it. */
  snapshot(): Promise<string | null>;
  setViewHidden(hidden: boolean): void;
  setAutoUpdate(enabled: boolean): Promise<void>;
  checkUpdate(): Promise<void>;
  /** The person agreed to updates from `host` (the one shown in the panel); it is remembered. */
  confirmUpdateSource(host: string): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  /** Check every connected server for a newer FSF (asks the npm registry now). */
  checkServerUpdates(): Promise<void>;
  /**
   * Install the newer FSF on that server; it restarts once no agent is working. An npx FSF on this
   * computer is stopped and started again with `@latest` instead: `busy` asks first, `force` stops anyway.
   */
  updateServer(id: string, force?: boolean): Promise<StopLocalResult | void>;
  /** An update that needs you: retry (optionally with another agent and model), skip a change, or stay. */
  updateChoice(id: string, choice: UpdateChoice): Promise<Answer<object>>;
  /** The agents that server can run, from FSF's own API, with why one isn't ready. */
  serverAgents(id: string): Promise<Answer<{ agents: ServerAgent[] }>>;
  serverModels(id: string, agentId: string): Promise<Answer<ServerModels>>;
  /** Windows: colours for the native caption buttons, computed from the shell's tokens. */
  setTitleBarColors(colors: { color: string; symbolColor: string }): void;
};
