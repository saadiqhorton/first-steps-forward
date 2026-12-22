// Pure ssh argv builders and the address parser for SSH hosts. Nothing here runs a process.
// Every argv is an array (no shell). A user value only ever reaches argv as the `ssh` target,
// after `--`, and it must pass validateTarget first. The remote command is a constant `sh -s`
// plus a numeric port, so no user text is ever inside a remote script.
import path from "node:path";
import { isIpAddress, isLoopbackHost } from "../../shared/address.ts";

export type SshEndpoint = { target: string; port?: number; useSshConfig?: true };

export type ParseConnectResult =
  | { ok: true; kind: "ssh"; endpoint: SshEndpoint }
  | { ok: true; kind: "direct" }
  | { ok: false; error: string };

export type TargetResult = { ok: true; target: string } | { ok: false; error: string };

/**
 * `interactive`: a run the person started (first connect, ensure, Sign in). Its prompts go through the
 * askpass helper (SSH_ASKPASS_REQUIRE=force), with one password prompt per run and no BatchMode.
 * `unattended`: a background reconnect. BatchMode=yes, so no prompt can appear; a missing credential
 * fails as Permission denied and the rail asks for Sign in. Unattended is the default, so a caller
 * that forgets the mode can't prompt silently.
 */
export type AuthMode = "interactive" | "unattended";

const COMMON_OPTIONS: readonly string[] = [
  "-o", "ExitOnForwardFailure=yes",
  "-o", "ServerAliveInterval=15",
  "-o", "ServerAliveCountMax=3",
  "-o", "ConnectTimeout=10",
];

/** The `-o` options for one run. Never a flag that lowers host-key checking. */
export function sshOptions(auth: AuthMode = "unattended"): string[] {
  if (auth === "interactive") return [...COMMON_OPTIONS, "-o", "NumberOfPasswordPrompts=1"];
  return [...COMMON_OPTIONS, "-o", "BatchMode=yes"];
}

/** The unattended options (BatchMode=yes). Kept for callers that build a run without a mode. */
export const SSH_OPTIONS: readonly string[] = sshOptions("unattended");

const NONCE_RE = /^[0-9a-f]{32}$/;

/**
 * The environment an interactive run adds: ssh runs `helper "<prompt>"` for every prompt and reads
 * its stdout. `channel` is the per-run socket or pipe, `nonce` the one-run secret that proves a
 * request came from this run. Neither is a credential; no answer is ever in this environment.
 */
export function askpassEnv(opts: { helper: string; channel: string; nonce: string }): Record<string, string> {
  if (!opts.helper || /[\r\n]/.test(opts.helper)) throw new Error("The askpass helper path is empty or has a line break.");
  if (!opts.channel || opts.channel.length > 200 || /[\r\n"]/.test(opts.channel)) throw new Error("The askpass channel is not a usable path.");
  if (!NONCE_RE.test(opts.nonce)) throw new Error("The askpass nonce must be 32 lowercase hex digits.");
  return {
    SSH_ASKPASS: opts.helper,
    SSH_ASKPASS_REQUIRE: "force",
    FSF_ASKPASS_CHANNEL: opts.channel,
    FSF_ASKPASS_NONCE: opts.nonce,
  };
}

const TARGET_RE = /^[A-Za-z0-9._@-]+$/;

export function validateTarget(text: string): TargetResult {
  const target = String(text ?? "");
  if (!target) return { ok: false, error: "Type an SSH host, like `me@box` or an ~/.ssh/config name." };
  if (target.startsWith("-")) return { ok: false, error: "An SSH host can't start with a dash." };
  if (!TARGET_RE.test(target))
    return { ok: false, error: "An SSH host can only use letters, digits, dots, dashes, underscores and one @." };
  const parts = target.split("@");
  if (parts.length > 2 || parts.some((p) => p === "" && parts.length === 2))
    return { ok: false, error: "An SSH host looks like `user@host`, with a name on each side of the @." };
  return { ok: true, target };
}

export function validatePort(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

const PORT_ERROR = "A port is a number from 1 to 65535.";

/** A plain host name: what a bare name must be to be read as a direct FSF address (http://<name>:3100). */
export const BARE_NAME_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Decide what the connect box text means. SSH for `user@host[:port]`, and for a bare name only when it is
 * one of `aliases` (the Host names in ~/.ssh/config that the connect screen lists). Every other bare name is
 * a direct FSF address, http://<name>:3100, as before. Direct FSF also takes `http(s)://`, `localhost`, IPs,
 * bracketed or bare IPv6, and `host:port`, through the existing address path (parseAddress).
 */
export function parseConnect(raw: string, aliases: readonly string[] = []): ParseConnectResult {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, error: "Type an address, like `192.168.1.40`, or an SSH host, like `me@box`." };
  if (/\s/.test(text)) return { ok: false, error: "An address can't contain spaces." };
  if (/^https?:\/\//i.test(text) || /^localhost/i.test(text) || text.startsWith("[")) return { ok: true, kind: "direct" };

  const at = text.indexOf("@");
  if (at >= 0) {
    const user = text.slice(0, at);
    const rest = text.slice(at + 1);
    if (rest.includes("[")) return { ok: false, error: "IPv6 addresses aren't supported over SSH yet." };
    const colons = rest.split(":").length - 1;
    if (colons > 1) return { ok: false, error: "IPv6 addresses aren't supported over SSH yet." };
    let host = rest;
    let port: number | undefined;
    if (colons === 1) {
      const [h = "", p = ""] = rest.split(":");
      host = h;
      const parsed = validatePort(p);
      if (parsed === null) return { ok: false, error: PORT_ERROR };
      port = parsed;
    }
    const target = validateTarget(`${user}@${host}`);
    if (!target.ok) return target;
    const useSshConfig = port === undefined && aliases.some((alias) => alias.toLowerCase() === host.toLowerCase());
    return {
      ok: true,
      kind: "ssh",
      endpoint: { target: target.target, ...(port === undefined ? {} : { port }), ...(useSshConfig ? { useSshConfig: true as const } : {}) },
    };
  }

  // No user: a bare IPv6 literal, host:port, an IP or loopback name is a direct FSF address.
  if (text.split(":").length - 1 > 1) return { ok: true, kind: "direct" };
  const [host = "", portText] = text.split(":");
  if (portText !== undefined) return { ok: true, kind: "direct" };
  if (isIpAddress(host) || isLoopbackHost(host)) return { ok: true, kind: "direct" };
  // A name the person has in ~/.ssh/config (listed on the connect screen) is an SSH host.
  const alias = aliases.find((a) => a.toLowerCase() === host.toLowerCase());
  if (alias !== undefined) {
    const target = validateTarget(alias);
    if (!target.ok) return target;
    return { ok: true, kind: "ssh", endpoint: { target: target.target, useSshConfig: true } };
  }
  // Any other bare name is FSF's direct address (http://<name>:3100). Only a plain host name gets that far.
  if (!BARE_NAME_RE.test(host) || host.startsWith("-")) return { ok: false, error: BARE_NAME_ERROR };
  return { ok: true, kind: "direct" };
}

const BARE_NAME_ERROR = "That isn't an address or an SSH host. Use an IP, a host name, `user@host`, or a Host name from ~/.ssh/config.";

export const SSH_DEFAULT_PORT = 22;

/** An SSH address: the user (empty for a bare ~/.ssh/config name), the host and the port. */
export type SshTarget = { user: string; host: string; port: number };

/** The address parts of a saved SSH target (`user@host` or a bare name), split the way parseConnect splits them. */
export function sshTargetOf(target: string, port = SSH_DEFAULT_PORT): SshTarget {
  const at = target.indexOf("@");
  return at < 0 ? { user: "", host: target, port } : { user: target.slice(0, at), host: target.slice(at + 1), port };
}

/** The address as the UI shows it: `me@box`, or `me@box:2222` when the ssh port is not 22. */
export function sshDisplay(target: string, port = SSH_DEFAULT_PORT): string {
  return port === SSH_DEFAULT_PORT ? target : `${target}:${port}`;
}

/**
 * The key for an SSH address. The remembered password and FSF's key files are keyed by it, not by the
 * server entry, so adding the same address again finds them. The host is lowercased (DNS ignores case); the
 * user is kept as typed (remote usernames are case-sensitive). Not a path: secrets.ts hashes it for file names.
 */
export function sshSecretKey(target: SshTarget): string {
  const host = target.host.toLowerCase();
  return target.user ? `${target.user}@${host}:${target.port}` : `${host}:${target.port}`;
}

/** Validated `-p` option (before `--`) and target (after it). Throws on bad input; callers validate first. */
function splitEndpoint(endpoint: SshEndpoint): { options: string[]; target: string } {
  const checked = validateTarget(endpoint.target);
  if (!checked.ok) throw new Error(checked.error);
  if (endpoint.port === undefined) return { options: [], target: checked.target };
  const port = validatePort(endpoint.port);
  if (port === null) throw new Error(PORT_ERROR);
  return { options: ["-p", String(port)], target: checked.target };
}

function remotePort(value: number): number {
  const port = validatePort(value);
  if (port === null) throw new Error(PORT_ERROR);
  return port;
}

/** `ssh -N -L 127.0.0.1:<local>:127.0.0.1:<remote> ... -- <target>`: a forward only, no command. */
export function tunnelArgs(opts: SshEndpoint & { localPort: number; remotePort: number; auth?: AuthMode }): string[] {
  const local = remotePort(opts.localPort);
  const remote = remotePort(opts.remotePort);
  const { options, target } = splitEndpoint(opts);
  return [...sshOptions(opts.auth), "-N", "-L", `127.0.0.1:${local}:127.0.0.1:${remote}`, ...options, "--", target];
}

/** POSIX single-quote quoting of one word. Only constant script text and validated numbers reach it. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * The remote command of a session: `sh -c '<script>' sh <port> <nodeFloor>`. The script is a constant
 * passed as one argv word, so the answer line on stdin is the only stdin the remote shell reads. `sh -s`
 * can't be used for that: its `read` takes the script's own next line (checked on this machine's
 * /bin/sh, which is bash; the sh -c test in ssh-session.test.ts covers the answer read). ssh joins the
 * argv into one command string for the remote shell, so the quoting here is what that shell sees.
 */
export function sessionRemoteCommand(opts: { script: string; remotePort: number; nodeFloor: string }): string {
  const port = remotePort(opts.remotePort);
  if (!/^\d+\.\d+\.\d+$/.test(opts.nodeFloor)) throw new Error(`The Node floor must be X.Y.Z, not ${JSON.stringify(opts.nodeFloor)}.`);
  return `sh -c ${shellQuote(opts.script)} sh ${port} ${opts.nodeFloor}`;
}

/**
 * One ssh run that carries the forward and the session: `ssh -L 127.0.0.1:<local>:127.0.0.1:<remote> ...
 * -- <target> <session command>`. No -N (the session runs a command). Stdin stays open for the install
 * answer. tunnelArgs (the forward alone) is unchanged. `identityFile` (key sign-in, Phase 5) adds `-i <file>`
 * before the forward; the agent and the user's ssh config still apply, so IdentitiesOnly is not set.
 */
export function sessionArgs(
  opts: SshEndpoint & { localPort: number; remotePort: number; script: string; nodeFloor: string; auth?: AuthMode; identityFile?: string },
): string[] {
  const local = remotePort(opts.localPort);
  const { options, target } = splitEndpoint(opts);
  const identity = opts.identityFile === undefined ? [] : ["-i", identityFileArg(opts.identityFile)];
  return [
    ...sshOptions(opts.auth),
    ...identity,
    "-L", `127.0.0.1:${local}:127.0.0.1:${remotePort(opts.remotePort)}`,
    ...options,
    "--",
    target,
    sessionRemoteCommand(opts),
  ];
}

/** A key file path as an argv word: absolute, no line break, and never read as an option. */
function identityFileArg(file: string): string {
  if (!path.isAbsolute(file) || file.startsWith("-") || /[\r\n]/.test(file)) throw new Error("The SSH key path must be an absolute path.");
  return file;
}

/** The key type and comment FSF Desktop gives its own key. No passphrase: the 0600 file is the credential. */
export const KEY_COMMENT = "fsf-desktop";

/** `ssh-keygen` argv for FSF's own ed25519 key at `file`. An argv array; the path is one word. */
export function keygenArgs(file: string): string[] {
  return ["-t", "ed25519", "-N", "", "-C", KEY_COMMENT, "-f", identityFileArg(file)];
}

/** A public key line FSF will send to the server: one ed25519 key line, nothing else (checked before any write). */
export const KEY_LINE_RE = /^ssh-ed25519 [A-Za-z0-9+/=]+ [A-Za-z0-9._-]*$/;

export function validateKeyLine(line: string): { ok: true; line: string } | { ok: false; error: string } {
  const text = String(line ?? "").trim();
  if (!KEY_LINE_RE.test(text)) return { ok: false, error: "The public key is not an ssh-ed25519 key line, so FSF Desktop did not send it." };
  return { ok: true, line: text };
}
