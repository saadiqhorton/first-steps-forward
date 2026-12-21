// The main-side end of ssh's sign-in prompts (Phase 5). ssh runs `SSH_ASKPASS "<prompt>"` for each
// prompt of an interactive run (SSH_ASKPASS_REQUIRE=force). The helper (resources/fsf-askpass) sends
// one request line over this run's local channel and prints the one answer it gets back. This module
// owns that channel: it checks the one-run nonce, classifies the prompt and asks the handler. The
// answer is returned to the helper and never stored, logged or put in an argv or env. Nothing here
// logs. The only place an answer is remembered is `redact`, which keeps it out of ssh's own stderr text.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, chmodSync, unlinkSync } from "node:fs";
import net from "node:net";
import path from "node:path";

export type PromptKind = "password" | "passphrase" | "hostkey" | "hostkey-changed" | "other";

export type AskPrompt = {
  kind: PromptKind;
  /** ssh's text, verbatim (control characters removed). A host-key prompt is several lines. */
  text: string;
  /** Whether the answer is typed as a secret. */
  masked: boolean;
  /** Host key prompts: the host ssh names, and the fingerprint it printed. */
  host?: string;
  fingerprint?: string;
};

/** The handler's reply. A host-key answer is `yes` or `no` (a reject is an ok answer of `no`). */
export type AskAnswer = { ok: true; answer: string } | { ok: false; reason: "cancel" | "unverified" | "changed" };

/** What happened to this run's prompts, for the failure message. `pending`: a prompt is open now. */
export type AskOutcome =
  | "none"
  | "pending"
  | "answered"
  | "cancel"
  | "rejected"
  | "unverified"
  | "changed"
  | "bad-nonce"
  | "bad-request"
  | "error";

export type AskHandler = (prompt: AskPrompt, signal: AbortSignal) => Promise<AskAnswer>;

export type AskpassRun = {
  /** The socket path (POSIX) or the pipe name (Windows). Goes in FSF_ASKPASS_CHANNEL. */
  channel: string;
  /** The one-run secret that proves a request came from this run. Goes in FSF_ASKPASS_NONCE. */
  nonce: string;
  outcome(): AskOutcome;
  /** Replaces any answer this run gave, so ssh's own text can be shown without it. */
  redact(text: string): string;
  /** Ends the channel, unlinks its socket and aborts an open prompt. */
  close(): void;
};

/** The longest request the server reads. A prompt plus its header is far below this. */
const MAX_REQUEST = 8 * 1024;
/** The socket path limit of the platform (sun_path) is 104 to 108 bytes; stay under the smaller one. */
const MAX_SOCKET_PATH = 100;
/** Answers shorter than this are not redacted: a one-letter secret would mangle every word it is in. */
const MIN_REDACT = 4;

/** Control characters other than tab and newline (a prompt may keep its line breaks). */
function isControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f;
}

/** The `\x1e` the helper writes for each line break of a multi-line prompt, turned back into `\n`. */
function decodePromptText(raw: string): string {
  const lined = raw.split("\u001e").join("\n");
  let out = "";
  for (const ch of lined) if (!isControl(ch.charCodeAt(0))) out += ch;
  return out;
}

/** True for any character an answer may not carry across the line protocol: a line break or a control character. */
function hasLineBreakOrControl(text: string): boolean {
  for (const ch of text) if (ch === "\r" || ch === "\n" || isControl(ch.charCodeAt(0))) return true;
  return false;
}

function hostOf(text: string): string | undefined {
  const m = /host '([^' ]+)/.exec(text);
  return m?.[1];
}

function fingerprintOf(text: string): string | undefined {
  return /\b(SHA256:[A-Za-z0-9+/=]+)/.exec(text)?.[1];
}

/**
 * Turns ssh's prompt text (and SSH_ASKPASS_PROMPT, `confirm` for yes/no questions) into what the
 * dialog needs. A prompt that says "password" is a password, even if ssh sent it as "other".
 */
export function classifyPrompt(raw: string, hint = ""): AskPrompt {
  const text = decodePromptText(raw);
  const host = hostOf(text);
  const fingerprint = fingerprintOf(text);
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/.test(text)) return { kind: "hostkey-changed", text, masked: false, host, fingerprint };
  if (hint === "confirm" || /Are you sure you want to continue connecting/.test(text))
    return { kind: "hostkey", text, masked: false, host, fingerprint };
  if (/passphrase/i.test(text)) return { kind: "passphrase", text, masked: true };
  if (/password/i.test(text)) return { kind: "password", text, masked: true };
  // Any other server prompt (keyboard-interactive, a code): shown verbatim, always typed as a secret.
  return { kind: "other", text, masked: true };
}

/** Creates the askpass folder for the sockets, mode 0700, so only this user can reach a run's channel. */
export function ensureAskpassDir(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return dir;
}

function newNonce(): string {
  return randomBytes(16).toString("hex");
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Opens the channel for one interactive run. Sync: the socket is bound before this returns, so the
 * first prompt can connect at once. POSIX: a `.sock` in `dir` (0700). Windows: a named pipe.
 */
export function startAskpass(opts: { dir: string; handler: AskHandler; platform?: NodeJS.Platform }): AskpassRun {
  const platform = opts.platform ?? process.platform;
  const nonce = newNonce();
  const token = randomBytes(6).toString("hex");
  const isWindows = platform === "win32";
  const channel = isWindows ? `fsf-askpass-${token}` : path.join(ensureAskpassDir(opts.dir), `${token}.sock`);
  if (!isWindows && Buffer.byteLength(channel) > MAX_SOCKET_PATH) {
    throw new Error(`The sign-in socket path is too long (${Buffer.byteLength(channel)} bytes). Move FSF Desktop's data folder to a shorter path.`);
  }

  let outcome: AskOutcome = "none";
  const secrets = new Set<string>();
  const controller = new AbortController();
  const sockets = new Set<net.Socket>();
  let closed = false;

  const reply = (socket: net.Socket, line: string) => {
    if (!socket.destroyed) socket.end(`${line}\n`);
  };

  const handle = async (socket: net.Socket, request: string): Promise<void> => {
    const m = /^ASK\t([0-9a-f]{32})\t([a-z]{0,16})\t([\s\S]*)$/.exec(request);
    if (!m) {
      outcome = "bad-request";
      return reply(socket, "REFUSED bad-request");
    }
    if (!sameSecret(m[1] as string, nonce)) {
      outcome = "bad-nonce";
      return reply(socket, "REFUSED bad-nonce");
    }
    const prompt = classifyPrompt(m[3] as string, m[2] as string);
    outcome = "pending";
    let result: AskAnswer;
    try {
      result = await opts.handler(prompt, controller.signal);
    } catch {
      outcome = "error";
      return reply(socket, "REFUSED error");
    }
    if (closed || socket.destroyed) return;
    if (!result.ok) {
      outcome = result.reason;
      return reply(socket, result.reason === "cancel" ? "CANCEL" : `REFUSED ${result.reason}`);
    }
    const answer = result.answer;
    // A line break or a control character can't cross the line protocol, and no prompt needs one.
    if (hasLineBreakOrControl(answer)) {
      outcome = "error";
      return reply(socket, "REFUSED error");
    }
    if (prompt.kind === "hostkey" || prompt.kind === "hostkey-changed") {
      if (answer !== "yes" && answer !== "no") {
        outcome = "error";
        return reply(socket, "REFUSED error");
      }
      outcome = answer === "yes" ? "answered" : "rejected";
    } else {
      outcome = "answered";
      if (answer.length >= MIN_REDACT) secrets.add(answer);
    }
    reply(socket, `OK ${answer}`);
  };

  // allowHalfOpen: the helper (socat) half-closes after it sends the request, and waits for the reply on the
  // open side. With the default, Node would end that side at once and the answer could never be written.
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket)); // the helper went away; the run's exit reports it
    let buffer = "";
    let handled = false;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      if (handled) return;
      buffer += chunk;
      if (buffer.length > MAX_REQUEST) {
        handled = true;
        outcome = "bad-request";
        return reply(socket, "REFUSED bad-request");
      }
      const at = buffer.indexOf("\n");
      if (at < 0) return;
      handled = true;
      void handle(socket, buffer.slice(0, at));
    });
  });
  server.on("error", () => {
    // The channel could not be served (for example, the name is taken). The helper then fails to
    // connect and ssh exits; the run reports that as a failed sign-in, not as this error.
    outcome = "error";
  });
  server.listen(isWindows ? `\\\\.\\pipe\\${channel}` : channel);

  return {
    channel,
    nonce,
    outcome: () => outcome,
    redact(text: string): string {
      let out = text;
      for (const secret of secrets) out = out.split(secret).join("••••");
      return out;
    },
    close(): void {
      if (closed) return;
      closed = true;
      controller.abort();
      for (const socket of sockets) socket.destroy();
      server.close();
      if (!isWindows && existsSync(channel)) {
        try {
          unlinkSync(channel);
        } catch {
          /* already gone */
        }
      }
      secrets.clear();
    },
  };
}
