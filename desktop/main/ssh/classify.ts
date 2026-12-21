// Turns one finished ssh run into a message for the user. Known failures match stderr text AND
// exit code 255 (ssh's own failure code; a remote command's code is its own). Anything else
// shows ssh's stderr as it is, truncated, never replaced. A host-key change never gets an
// accept path here.
import type { SshRunResult } from "./run.ts";

export type SshFailureCode =
  | "ssh-missing"
  | "ssh-start"
  | "timeout"
  | "signal"
  | "auth"
  | "host-key-unknown"
  | "host-key-changed"
  | "unresolved-host"
  | "refused"
  | "timed-out"
  | "unknown";

export type SshFailure = {
  code: SshFailureCode;
  message: string;
  /** The ssh line (or fingerprint) the message came from, so the real cause is still shown. */
  detail?: string;
};

const MAX_TEXT = 400;

function truncate(text: string, max = MAX_TEXT): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** The host part of `user@host`, for the commands we print. */
function hostOf(target: string | undefined): string {
  if (!target) return "<host>";
  const at = target.lastIndexOf("@");
  return at >= 0 ? target.slice(at + 1) : target;
}

function firstLine(stderr: string, pattern: RegExp): string | undefined {
  return stderr.split(/\r?\n/).find((line) => pattern.test(line))?.trim();
}

function fingerprint(stderr: string): string | undefined {
  return /\b(SHA256:[A-Za-z0-9+/=]+)/.exec(stderr)?.[1];
}

/** The text for a changed host key. It has no accept action anywhere in FSF Desktop. */
export function hostKeyChangedMessage(host: string): string {
  return `The server's host key has changed since you last connected, so FSF won't connect. This can mean someone is intercepting the connection. If the server was reinstalled, remove the old key with \`ssh-keygen -R ${host}\` and try again.`;
}

/**
 * The failure to show for a finished run, or `null` when ssh exited 0. `target` (`user@host`) only
 * fills the host name in the advice text.
 */
export function classifySshFailure(result: SshRunResult, target?: string): SshFailure | null {
  if (result.notFound) {
    return {
      code: "ssh-missing",
      message:
        "ssh was not found. Install the OpenSSH client: on Windows, add the OpenSSH Client optional feature; macOS and Linux include it.",
    };
  }
  if (result.spawnError) return { code: "ssh-start", message: `ssh could not start: ${truncate(result.spawnError)}` };
  if (result.timedOut) return { code: "timeout", message: "ssh did not finish in time, so it was stopped." };
  if (result.code === 0) return null;
  const stderr = result.stderr;
  if (result.code !== 255) {
    if (result.code === null)
      return { code: "signal", message: `ssh was stopped by signal ${result.signal ?? "unknown"}.` };
    return { code: "unknown", message: truncate(stderr) || `ssh exited with code ${result.code} and printed nothing.` };
  }

  const host = hostOf(target);
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/.test(stderr)) {
    const fp = fingerprint(stderr);
    return {
      code: "host-key-changed",
      message: hostKeyChangedMessage(host),
      detail: fp ? `Fingerprint: ${fp}` : undefined,
    };
  }
  if (/Host key verification failed/.test(stderr)) {
    const fp = fingerprint(stderr);
    return {
      code: "host-key-unknown",
      message: `ssh does not know this server's host key yet. Run \`ssh ${target ?? host}\` once in a terminal, check the fingerprint, and accept it. Then try again.`,
      detail: fp ? `Fingerprint: ${fp}` : undefined,
    };
  }
  if (/Permission denied/.test(stderr)) {
    const denied = firstLine(stderr, /Permission denied/);
    const keyHint = /publickey/.test(stderr)
      ? "The server did not accept your key. Load the key into ssh-agent (`ssh-add`) or set IdentityFile for this host in ~/.ssh/config."
      : "The server did not accept the sign-in. Check the password or passphrase and try again, or use a key or ssh-agent.";
    return { code: "auth", message: keyHint, detail: denied ? truncate(denied) : undefined };
  }
  if (/Could not resolve hostname/.test(stderr)) {
    return {
      code: "unresolved-host",
      message: "Could not resolve that host name. Check the spelling, or the Host entry in ~/.ssh/config.",
      detail: truncate(firstLine(stderr, /Could not resolve hostname/) ?? ""),
    };
  }
  if (/Connection refused/.test(stderr)) {
    return {
      code: "refused",
      message: "The connection was refused. Check that SSH is running on that host and port.",
      detail: truncate(firstLine(stderr, /Connection refused/) ?? ""),
    };
  }
  if (/timed out/i.test(stderr)) {
    return {
      code: "timed-out",
      message: "The connection timed out. Check the address, and that the host is on and reachable.",
      detail: truncate(firstLine(stderr, /timed out/i) ?? ""),
    };
  }
  return { code: "unknown", message: truncate(stderr) || "ssh exited with code 255 and printed nothing." };
}
