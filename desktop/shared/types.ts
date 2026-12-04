// State the main process pushes to the shell renderer, and the API the preload exposes.

export type ServerViewStatus = "loading" | "online" | "offline";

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
  /** Why the last load failed, in ADE Desktop's words. */
  error: string | null;
  /** The rail monogram: a letter or "#" plus a number, never a bare digit. */
  monogram: string;
  /** Updating this ADE from here (its own /api/update); null when there is nothing to say. */
  update: ServerUpdateInfo | null;
  /** Agents waiting for you on this server (0 when unknown, signed out or in view). */
  attention: number;
  /** Paired with the ADE password: this app holds a device key for it (this run or remembered). */
  paired: boolean;
  /** The device key is saved on this computer (survives a restart). */
  remembered: boolean;
  /** Its certificate is no longer the one pinned when it was paired. Never auto-accepted. */
  certChanged: boolean;
};

/** One kept Customize change that could not be re-applied onto the new ADE. */
export type ServerUpdateChange = {
  id: string;
  title: string;
  /** Customize's own reason, e.g. a conflict, or the fix session that could not start. */
  reason: string | null;
  /** The agent and model the last try used (or, before any retry, the change's own agent). */
  agentId: string | null;
  model: string | null;
};

/** What ADE Desktop knows about updating one server's ADE. */
export type ServerUpdateInfo = {
  /** What is newer: a version, or "3 new commits" for a source checkout. Null when nothing is. */
  available: string | null;
  /** Why it can't update (a dirty checkout, an npx run, an old ADE), in its words; else null. */
  note: string | null;
  phase: "idle" | "updating" | "reconnecting" | "installed" | "done" | "failed" | "needs-you";
  target: string | null;
  /** An npx ADE on this computer: the update is stopping it and starting `npx …@latest`. */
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

/** The ADE password step: opened by the main process, drawn inline on the connect screen. */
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

/** A server found on the network or on Tailscale and confirmed with ADE's own hello. */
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
  /** This app instance started the running ADE (stopping it kills that process; any other ADE is asked to stop). */
  owned: boolean;
  via: "ade" | "npx" | null;
  /** Last ~200 lines of ADE's output (ANSI removed), live while this app owns the ADE. */
  log: string[];
  /** here: from the ADE this app started. earlier: the log file of one it started before; it may not be the one running now. */
  logFrom: "here" | "earlier";
  error: string | null;
};

/** Stop on "This computer". `busy`: agents are working; ask, then stop again with `force`. */
export type StopLocalResult =
  | { ok: true }
  | { ok: false; kind: "busy"; working: number; message: string }
  | { ok: false; kind: "failed"; message: string };

export type UpdateStatus = "idle" | "checking" | "uptodate" | "available" | "downloading" | "ready" | "error" | "no-source" | "confirm";

/** ADE Desktop's own update. `supported: false` means this install can't update itself (see `reason`). */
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
  /** The open ADE password step, if any. */
  prompt: PairingPrompt | null;
  maxLive: number;
  update: UpdateState;
};

export type ConnectResult =
  | { ok: true; id: string }
  /** The server needs the ADE password: the step is in `ShellState.prompt`. */
  | { ok: false; kind: "password"; message: string; display?: string }
  | { ok: false; kind: "invalid" | "unreachable" | "not-ade" | "local-stopped" | "pairing-off"; message: string; display?: string };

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
  /** Send the ADE password for the open step. */
  pair(promptId: string, password: string, remember: boolean): Promise<PairResult>;
  cancelPair(promptId: string): Promise<void>;
  /** After a changed certificate: forget this server's pin and key, then open the password step. */
  forgetAndPair(id: string): Promise<ConnectResult>;
  removeFromRail(id: string): Promise<void>;
  removeSaved(id: string): Promise<void>;
  startLocal(useNpx: boolean): Promise<void>;
  /** Stop ADE on this computer, whoever started it. `force`: even while agents are working. */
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
  /** Check every connected server for a newer ADE (asks the npm registry now). */
  checkServerUpdates(): Promise<void>;
  /**
   * Install the newer ADE on that server; it restarts once no agent is working. An npx ADE on this
   * computer is stopped and started again with `@latest` instead: `busy` asks first, `force` stops anyway.
   */
  updateServer(id: string, force?: boolean): Promise<StopLocalResult | void>;
  /** An update that needs you: retry (optionally with another agent and model), skip a change, or stay. */
  updateChoice(id: string, choice: UpdateChoice): Promise<Answer<object>>;
  /** The agents that server can run, from ADE's own API, with why one isn't ready. */
  serverAgents(id: string): Promise<Answer<{ agents: ServerAgent[] }>>;
  serverModels(id: string, agentId: string): Promise<Answer<ServerModels>>;
  /** Windows: colours for the native caption buttons, computed from the shell's tokens. */
  setTitleBarColors(colors: { color: string; symbolColor: string }): void;
};
