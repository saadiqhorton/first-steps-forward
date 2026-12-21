// The SSH servers a Desktop connects through: one Tunnel per saved ssh server, the local port each one
// forwards onto, and the status the rail and address bar show. Nothing here imports Electron, so the
// connect path runs under node --test against the fake ssh (desktop/test/fixtures/fake-ssh.ts). Desktop
// (desktop.ts) decides what "online" means for its views; this module only reports what the tunnel says.
import { randomBytes } from "node:crypto";
import { FSF_PORT } from "../../shared/address.ts";
import type { ServerViewStatus, SshAsk, SshServerStatus } from "../../shared/types.ts";
import { SSH_DEFAULT_PORT, sshSecretKey, sshTargetOf, type AuthMode } from "./args.ts";
import type { AskAnswer, AskPrompt } from "./askpass.ts";
import type { ServerStore } from "../server-store.ts";
import type { PortChoice } from "./ports.ts";
import type { SshSecrets } from "./secrets.ts";
import { chooseLocalPort, Tunnel, type KeyInstall, type TunnelOptions, type TunnelStatus } from "./tunnel.ts";

/** Tunnel settings the Desktop passes through (ssh binary, env, clock and hello checks in tests). */
export type TunnelSettings = Partial<Omit<TunnelOptions, "target" | "localPort" | "remotePort" | "onStatus">>;

export type SshHostsOptions = {
  store: ServerStore;
  /** Remembered passwords and FSF's key files for SSH servers (secrets.ts). */
  secrets: SshSecrets;
  tunnel?: TunnelSettings;
  /** Overrides the free-port probe (tests). */
  isFreePort?: (port: number) => Promise<boolean>;
  /** The tunnel answered /api/hello through the forward. `activate`: the person asked for this server. */
  onOnline: (id: string, activate: boolean) => void;
  /** A server's connection changed, or it stopped (`offline`). */
  onChange: (id: string) => void;
  /**
   * Interactive runs take ssh's prompts through the askpass helper. Omitted: a connect can't be
   * interactive, and every run is unattended (BatchMode=yes). `platform` decides what Windows shows.
   */
  askpass?: { helper: string; dir: string; platform?: NodeJS.Platform };
};

type Entry = {
  /** Null until the local port is chosen. */
  tunnel: Tunnel | null;
  localPort: number | null;
  /** The address key (args.ts sshSecretKey) that the remembered password and key files are kept under. */
  secretKey: string;
  /** Show the server (switch to it) when it comes online. Cleared once it has. */
  activate: boolean;
  /** Started by the person (first connect, Sign in): its prompts are asked. */
  interactive: boolean;
  /** Null until the tunnel reports its first status. */
  status: TunnelStatus | null;
  /** This connect added `-i <key>` (the key was set up on this server). */
  identityUsed: boolean;
  /** A password was answered on this connect (typed, or the remembered one). */
  passwordUsed: boolean;
  /** The remembered password was given to ssh on this connect. It is tried once; a rejection deletes it. */
  rememberedUsed: boolean;
  /** A typed password the person asked to remember. Saved only once the connect is online. */
  pendingRemember: string | null;
};

/** A prompt the person has not answered yet. `id` is the server, `promptId` what the answer is sent with. */
type OpenAsk = { id: string; promptId: string; prompt: AskPrompt; entry: Entry; settle: (answer: AskAnswer) => void };

/** The message for a remembered password that ssh refused. It is deleted, and the person is asked again. */
export const REMEMBERED_REJECTED = "The saved password was rejected, so FSF Desktop removed it. Click Sign in to type the password again.";

/** Connection states a new connect joins rather than restarts. */
const IN_PROGRESS: ReadonlySet<string> = new Set(["connecting", "installing", "starting"]);

/**
 * What the rail and the address bar show for a server: `loading` while connecting, installing or
 * starting; `offline` while reconnecting and on error (the rail's Retry is the same button as for a
 * direct server that is offline). `base` is the direct server's own status, used once the tunnel is up.
 */
export function railStatusOf(
  ssh: SshServerStatus | null,
  base: { status: ServerViewStatus; error: string | null },
): { status: ServerViewStatus; error: string | null } {
  if (!ssh || ssh.state === "online" || ssh.state === "offline") return base;
  switch (ssh.state) {
    case "connecting":
    case "installing":
    case "starting":
      return { status: "loading", error: null };
    case "reconnecting":
      return { status: "offline", error: ssh.error?.message ?? "The connection dropped. Reconnecting…" };
    case "error":
      return { status: "offline", error: ssh.error?.message ?? "Couldn't connect." };
  }
}

/**
 * A prompt that is refused without asking the person: a changed host key (no accept action), and any
 * password or passphrase on Windows, where password sign-in is not verified. Null: ask the person.
 */
export function refusalFor(prompt: AskPrompt, platform: NodeJS.Platform): AskAnswer | null {
  if (prompt.kind === "hostkey-changed") return { ok: false, reason: "changed" };
  if (platform === "win32" && prompt.kind !== "hostkey") return { ok: false, reason: "unverified" };
  return null;
}

/** What the renderer gets of an open prompt. The id is what the answer is sent back with. */
function askOf(open: OpenAsk, secrets: SshSecrets): SshAsk {
  const p = open.prompt;
  const kind = p.kind === "hostkey" ? "hostkey" : p.kind === "password" ? "password" : p.kind === "passphrase" ? "passphrase" : "other";
  const note = secrets.rememberNote;
  return {
    promptId: open.promptId,
    kind,
    text: p.text,
    masked: p.masked,
    canRemember: secrets.canRemember,
    ...(note ? { rememberNote: note } : {}),
    ...(p.host ? { host: p.host } : {}),
    ...(p.fingerprint ? { fingerprint: p.fingerprint } : {}),
  };
}

/** A tunnel's status as the Desktop shows it. `offline` is not a status to show: the server is simply not connected. */
export function sshStatusOf(status: TunnelStatus | null): SshServerStatus | null {
  if (!status) return { state: "connecting" };
  if (status.state === "offline") return null;
  return {
    state: status.state,
    ...(status.install ? { install: status.install } : {}),
    ...(status.retryInMs !== undefined ? { retryInMs: status.retryInMs } : {}),
    ...(status.error
      ? {
          error: { message: status.error.message, ...(status.error.detail ? { detail: status.error.detail } : {}) },
          ...(status.error.signIn ? { signIn: true } : {}),
        }
      : {}),
  };
}

export class SshHosts {
  readonly #opts: SshHostsOptions;
  readonly #entries = new Map<string, Entry>();
  readonly #asks = new Map<string, OpenAsk>();

  constructor(opts: SshHostsOptions) {
    this.#opts = opts;
  }

  /** The saved ssh server for this target, FSF port and ssh port, created on first use with a free local port. */
  async addTarget(target: string, remotePort = FSF_PORT, sshPort = SSH_DEFAULT_PORT, useSshConfig = false): Promise<string> {
    const found = this.#opts.store
      .list()
      .find(
        (s) =>
          s.transport.kind === "ssh" &&
          s.transport.target === target &&
          (s.transport.sshPort ?? SSH_DEFAULT_PORT) === sshPort &&
          Boolean(s.transport.useSshConfig) === useSshConfig &&
          s.transport.remotePort === remotePort,
      );
    if (found) return found.id;
    const choice = await this.#choosePort(null, null);
    // A new target gets a free port; the saved one is kept by connect() from then on.
    const transport = { kind: "ssh" as const, target, sshPort, ...(useSshConfig ? { useSshConfig: true as const } : {}), remotePort, localPort: choice.port };
    return this.#opts.store.upsert({ name: target, transport }).id;
  }

  /**
   * Start the connection to a saved ssh server (ensure, then tunnel, in one sign-in). A connect that is
   * already running is joined; `activate` is remembered for when it comes online. A failed, dropped or
   * stopped connection starts again at once. `interactive`: the person asked (first connect, Sign in),
   * so ssh's prompts are asked. A background connect (startup, a reconnect) is unattended.
   */
  async connect(id: string, { activate, interactive = false }: { activate: boolean; interactive?: boolean }): Promise<void> {
    const current = this.#entries.get(id);
    const state = current?.status?.state ?? (current ? "connecting" : null);
    // A running unattended connect is not upgraded in place: an ssh process can't take a prompt later.
    const upgrade = interactive && current !== undefined && !current.interactive;
    if (current && state && IN_PROGRESS.has(state) && !upgrade) {
      current.activate ||= activate;
      return;
    }
    if (state === "online") return;
    const server = this.#opts.store.get(id);
    if (!server || server.transport.kind !== "ssh") return;
    const { transport } = server;
    const entry: Entry = {
      tunnel: null,
      localPort: null,
      secretKey: sshSecretKey(sshTargetOf(transport.target, transport.sshPort ?? SSH_DEFAULT_PORT)),
      activate,
      interactive,
      status: null,
      identityUsed: false,
      passwordUsed: false,
      rememberedUsed: false,
      pendingRemember: null,
    };
    const previousPort = current?.localPort ?? null;
    this.#entries.set(id, entry);
    current?.tunnel?.stop();
    this.#opts.onChange(id);
    let choice: PortChoice;
    try {
      choice = await this.#choosePort(transport.localPort, previousPort);
    } catch (error) {
      if (this.#entries.get(id) === entry) this.#fail(id, entry, error instanceof Error ? error.message : String(error));
      return;
    }
    if (this.#entries.get(id) !== entry) return; // stopped while the port was chosen
    if (choice.changed) this.#opts.store.upsert({ id, name: server.name, transport: { ...transport, localPort: choice.port } });
    entry.localPort = choice.port;
    const askpass = this.#opts.askpass;
    const auth: AuthMode = interactive && askpass ? "interactive" : "unattended";
    const { secrets } = this.#opts;
    // Key sign-in: once the server has FSF's key, every later connect adds -i <key> (the agent and config still apply).
    entry.identityUsed = secrets.keyReady(entry.secretKey);
    entry.tunnel = new Tunnel({
      ...this.#opts.tunnel,
      target: transport.target,
      ...(transport.useSshConfig ? {} : { port: transport.sshPort ?? SSH_DEFAULT_PORT }),
      localPort: choice.port,
      remotePort: transport.remotePort,
      auth,
      ...(entry.identityUsed ? { identityFile: secrets.keyFile(entry.secretKey) } : {}),
      ...(auth === "interactive" && askpass
        ? { askpass: { ...askpass, handler: (prompt: AskPrompt, signal: AbortSignal) => this.#ask(id, entry, prompt, signal) } }
        : {}),
      onStatus: (status) => this.#onStatus(id, entry, status),
    });
    entry.tunnel.start();
  }

  /** The person's answer to the install question: true installs FSF there, false skips (nothing starts). */
  answer(id: string, install: boolean): boolean {
    const tunnel = this.#entries.get(id)?.tunnel;
    return tunnel ? tunnel.answer(install) : false;
  }

  /**
   * The person's answer to an open sign-in prompt. `answer` null is Cancel. A host key's Cancel is a
   * reject (`no`). `remember`: a typed password is kept once the connect is online (only where the keyring
   * allows it). Returns false when no such prompt is open, so a late click writes nothing. The answer is
   * handed to the helper once; only `remember` keeps it, encrypted.
   */
  answerAsk(promptId: string, answer: string | null, remember = false): boolean {
    const open = this.#asks.get(promptId);
    if (!open) return false;
    const hostKey = open.prompt.kind === "hostkey";
    if (hostKey && answer !== null && answer !== "yes" && answer !== "no") return false;
    if (answer === null) open.settle(hostKey ? { ok: true, answer: "no" } : { ok: false, reason: "cancel" });
    else {
      if (open.prompt.kind === "password") {
        open.entry.passwordUsed = true;
        if (remember && this.#opts.secrets.canRemember) open.entry.pendingRemember = answer;
      }
      open.settle({ ok: true, answer });
    }
    return true;
  }

  /**
   * The askpass handler for one interactive run. Windows is not verified for password prompts, so they
   * are refused with that message. A changed host key has no accept action at all.
   */
  #ask(id: string, entry: Entry, prompt: AskPrompt, signal: AbortSignal): Promise<AskAnswer> {
    const refused = refusalFor(prompt, this.#opts.askpass?.platform ?? process.platform);
    if (refused) return Promise.resolve(refused);
    // A remembered password is tried once per connect: the first password prompt gets it, a second one asks.
    if (prompt.kind === "password" && !entry.rememberedUsed) {
      const saved = this.#opts.secrets.password(entry.secretKey);
      if (saved !== null) {
        entry.rememberedUsed = true;
        entry.passwordUsed = true;
        return Promise.resolve({ ok: true, answer: saved });
      }
    }
    return new Promise<AskAnswer>((resolve) => {
      const promptId = randomBytes(16).toString("hex");
      const settle = (answer: AskAnswer) => {
        if (!this.#asks.delete(promptId)) return;
        signal.removeEventListener("abort", onAbort);
        resolve(answer);
        this.#opts.onChange(id);
      };
      const onAbort = () => settle({ ok: false, reason: "cancel" });
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      this.#asks.set(promptId, { id, promptId, prompt, entry, settle });
      this.#opts.onChange(id);
    });
  }

  /** Disconnect: stops the ssh this app started for the server. The remote FSF keeps running. */
  stop(id: string): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    this.#entries.delete(id);
    entry.tunnel?.stop();
    this.#opts.onChange(id);
  }

  /** Quit: stop every ssh this app started. Nothing is killed by name. */
  stopAll(): void {
    for (const id of [...this.#entries.keys()]) this.stop(id);
  }

  isOnline(id: string): boolean {
    return this.#entries.get(id)?.status?.state === "online";
  }

  /** The connection for the rail, or null when there is none (not connected, or stopped). */
  statusOf(id: string): SshServerStatus | null {
    const entry = this.#entries.get(id);
    if (!entry) return null;
    const status = sshStatusOf(entry.status);
    if (!status) return status;
    // Offered once a password sign-in works and FSF has no key on this server yet.
    const keyOffer = entry.status?.state === "online" && entry.passwordUsed && !this.#opts.secrets.keyReady(entry.secretKey);
    const open = [...this.#asks.values()].find((a) => a.id === id);
    return {
      ...status,
      ...(keyOffer ? { keyOffer: true } : {}),
      ...(open ? { ask: askOf(open, this.#opts.secrets) } : {}),
    };
  }

  /**
   * Key sign-in (Phase 5): creates FSF's key if needed, then sends its public line over the live session
   * (one ssh process, no second sign-in). On success the server takes the key, so later connects use it.
   */
  async setUpKey(id: string): Promise<KeyInstall> {
    const entry = this.#entries.get(id);
    if (!entry?.tunnel || entry.status?.state !== "online") return { ok: false, message: "Connect to the server first, then set up key sign-in." };
    const tunnel = entry.tunnel;
    let line: string;
    try {
      line = await this.#opts.secrets.ensureKey(entry.secretKey);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    if (this.#entries.get(id) !== entry || entry.tunnel !== tunnel) return { ok: false, message: "The connection changed while the key was made. Connect again and retry." };
    const result = await tunnel.installKey(line);
    if (result.ok) {
      this.#opts.secrets.markKeyReady(entry.secretKey);
      this.#opts.onChange(id);
    }
    return result;
  }

  /** The address key of a saved ssh server, or null when the id is not one. */
  #secretKeyOf(id: string): string | null {
    const server = this.#opts.store.get(id);
    return server?.transport.kind === "ssh"
      ? sshSecretKey(sshTargetOf(server.transport.target, server.transport.sshPort ?? SSH_DEFAULT_PORT))
      : null;
  }

  /** The key line FSF added on this server, or null when key sign-in is not set up. */
  keyLineOf(id: string): string | null {
    const key = this.#secretKeyOf(id);
    return key === null ? null : this.#opts.secrets.publicKeyLine(key);
  }

  /** Forget: the remembered password and FSF's key files for this address go. The line on the server stays. */
  #forgetSecrets(key: string): void {
    this.#opts.secrets.forgetPassword(key);
    this.#opts.secrets.forgetKey(key);
  }

  /**
   * Remove from rail and Forget (Phase 7). Stops this server's tunnel and deletes its saved entry, which
   * frees its local port. The remembered password and FSF's key files belong to the address, so they stay
   * for Remove and go with `forget`. The remote box is never contacted, and the key line on the server stays.
   * `clearPartition` clears the server's web session (Electron's, so the caller passes it in).
   */
  async remove(id: string, { forget, clearPartition }: { forget: boolean; clearPartition: () => Promise<void> }): Promise<void> {
    const key = this.#secretKeyOf(id);
    this.stop(id);
    this.#opts.store.remove(id);
    if (forget && key !== null) this.#forgetSecrets(key);
    await clearPartition();
  }

  #onStatus(id: string, entry: Entry, status: TunnelStatus): void {
    if (this.#entries.get(id) !== entry) return;
    if (status.state === "offline") {
      this.#entries.delete(id);
      this.#opts.onChange(id);
      return;
    }
    // A remembered password that ssh refused is deleted at once; the person is asked again (Sign in).
    if (status.state === "error" && status.error?.code === "auth" && entry.rememberedUsed) {
      this.#opts.secrets.forgetPassword(entry.secretKey);
      status = { ...status, error: { ...status.error, message: REMEMBERED_REJECTED, signIn: true } };
    }
    entry.status = status;
    if (status.state === "online") {
      // A typed password the person asked to keep is saved now that ssh accepted it.
      if (entry.pendingRemember !== null) {
        this.#opts.secrets.savePassword(entry.secretKey, entry.pendingRemember);
        entry.pendingRemember = null;
      }
      // Key sign-in works when a connect with the key goes on without a password: then the password goes.
      if (entry.identityUsed && !entry.passwordUsed) this.#opts.secrets.forgetPassword(entry.secretKey);
      const activate = entry.activate;
      entry.activate = false;
      this.#opts.onOnline(id, activate);
    }
    this.#opts.onChange(id);
  }

  #fail(id: string, entry: Entry, message: string): void {
    entry.status = { state: "error", target: "", localPort: entry.localPort ?? 0, remotePort: FSF_PORT, attempt: 0, error: { code: "no-free-local-port", message } };
    this.#opts.onChange(id);
  }

  /** A saved port is kept when it is free, or when it is the port this server's own previous tunnel used. */
  #choosePort(saved: number | null, ownPort: number | null): Promise<PortChoice> {
    return chooseLocalPort(saved, {
      isOwnTunnel: (port) => ownPort !== null && port === ownPort,
      ...(this.#opts.isFreePort ? { isFreePort: this.#opts.isFreePort } : {}),
    });
  }
}
