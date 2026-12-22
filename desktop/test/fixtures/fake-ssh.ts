// Writes a fake `ssh` into a bin folder, in the style of fake-fsf.ts. Every run appends one JSON
// line {args, stdin} to FAKE_SSH_LOG. Behaviour follows FAKE_SSH_SCENARIO:
//   forward (-L)    a real TCP forwarder to the remote port (drop-after-ms exits 255 after
//                   FAKE_SSH_DROP_MS, default 300). Any scenario except hang and the failures below.
//   REMOTE_SCENARIOS (no -L): the stdin runs on the remote side. That is a real `/bin/sh -s -- <port>`
//                   with PATH = FAKE_SSH_REMOTE_PATH and HOME = FAKE_SSH_REMOTE_HOME, so the probe,
//                   start and install scripts themselves run. remoteEnv() builds that fake remote box.
//   session (-L and a remote command): one ssh run for the forward and the command, as sessionArgs()
//                   builds it. The command runs as `/bin/sh -c <command>` with the fake remote PATH and
//                   HOME. Stdin is piped live to it, so the Desktop's answer line reaches the remote shell.
//                   FAKE_SSH_ANSWER=install|skip makes fake-ssh itself write that answer on `FSF-ASK`.
//                   A signal to fake-ssh hangs up the remote shell (SIGHUP) and closes its stdin.
//   remote-silent   exits 0 without running anything (a broken remote).
//   FAKE_SSH_FAILURES: ssh's own text on stderr, exit 255, nothing runs.
//   hang            never exits (for the timeout).
//   askpass-*       an interactive run (SSH_ASKPASS_REQUIRE=force): runs $SSH_ASKPASS "<prompt>" as ssh does
//                   (SSH_ASKPASS_PROMPT=confirm for the host key), never reads a tty, and compares the answer
//                   with the scenario's secret (ASKPASS_SCENARIOS). A mismatch or no answer is ssh's
//                   "Permission denied (password)." (or "Host key verification failed." for a host key). With
//                   BatchMode=yes it does not ask at all. On a match the run carries on as `session` does.
// It never reads a tty and never touches the real ~/.ssh: the test passes an env with only PATH
// and the remote variables.
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isFreeLoopbackPort } from "../../main/ssh/tunnel.ts";

/**
 * A free-port probe for the SshHosts `isFreePort` test seam, limited to one slice of the local port range. Each
 * test file gets its own slice: the chooser takes the lowest free port and holds none between its probe and the
 * ssh forward's bind (seconds later, after a sign-in prompt), so two test processes on one shared range can pick
 * the same port, and the second forward then fails to bind.
 */
export function sliceProbe(min: number, max: number): (port: number) => Promise<boolean> {
  return async (port) => port >= min && port <= max && isFreeLoopbackPort(port);
}

/** ssh's own failure text, per scenario. Exit code is always 255. */
export const FAKE_SSH_FAILURES: Record<string, string> = {
  "auth-denied": "user@box: Permission denied (publickey).\n",
  "hostkey-unknown":
    "The authenticity of host 'box (192.0.2.10)' can't be established.\n" +
    "ED25519 key fingerprint is SHA256:FakeFingerprintUnknown000000000000000000000.\n" +
    "This key is not known by any other names.\n" +
    "Host key verification failed.\n",
  "hostkey-changed":
    "@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n" +
    "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n" +
    "@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n" +
    "IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!\n" +
    "The fingerprint for the ED25519 key sent by the remote host is\n" +
    "SHA256:FakeFingerprintChanged0000000000000000000000.\n" +
    "Host key verification failed.\n",
  unresolved: "ssh: Could not resolve hostname nobox.invalid: Name or service not known\n",
  refused: "ssh: connect to host 127.0.0.1 port 1: Connection refused\n",
  other: "ssh: something new happened\n",
};

/**
 * Scenarios whose remote side is a fake box. `node-via-nvm`: Node exists only under ~/.nvm and
 * ~/.nvm/nvm.sh puts it on PATH. `no-node`: none anywhere. `old-node`: `node -p process.version`
 * says v20.11.0 (below the floor; fsf is installed, so a start step would run it). `fsf-missing`: fsf
 * not installed, npm installs it on yes. `npm-eacces`: npm fails the way a root-owned prefix does.
 * `port-taken`: the test answers on the port first. `start-timeout`: fsf starts and dies. `ok`: fsf
 * installed, not running; the start step starts it and it answers hello.
 */
export const REMOTE_SCENARIOS = [
  "ok",
  "node-via-nvm",
  "no-node",
  "old-node",
  "fsf-missing",
  "npm-eacces",
  "port-taken",
  "start-timeout",
  "remote-silent",
] as const;

/**
 * The sign-in prompts for the askpass-* scenarios. `prompt` is ssh's text (a host key's is several lines),
 * `accept` the one answer that lets the run go on (a host key's is `yes`), `hint` the SSH_ASKPASS_PROMPT ssh
 * sets. The secrets are the fixture's, not the desktop's: a test that wants a wrong answer gives one.
 */
export const ASKPASS_SCENARIOS: Record<string, { prompt: string; accept: string; hint: string; hostKey?: boolean }> = {
  "askpass-password": { prompt: "fake-user@box's password: ", accept: "fake-pass-7731", hint: "" },
  "askpass-passphrase": { prompt: "Enter passphrase for key '/fake/home/.ssh/id_ed25519': ", accept: "fake-phrase-4419", hint: "" },
  "askpass-mfa-text": { prompt: "Verification code for fake-user: ", accept: "806214", hint: "" },
  "askpass-hostkey": {
    prompt:
      "The authenticity of host 'box (192.0.2.10)' can't be established.\n" +
      "ED25519 key fingerprint is SHA256:FakeFingerprintUnknown000000000000000000000.\n" +
      "This key is not known by any other names.\n" +
      "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
    accept: "yes",
    hint: "confirm",
    hostKey: true,
  },
  // ssh does not ask about a changed key at all: it prints the warning and fails (see FAKE_SSH_FAILURES).
  "askpass-hostkey-changed": {
    prompt: "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nAre you sure you want to continue connecting (yes/no/[fingerprint])? ",
    accept: "yes",
    hint: "confirm",
    hostKey: true,
  },
};

export const FAKE_SSH_SCENARIOS: string[] = [
  ...REMOTE_SCENARIOS,
  "drop-after-ms",
  "hang",
  ...Object.keys(FAKE_SSH_FAILURES),
  ...Object.keys(ASKPASS_SCENARIOS),
];

const FIXTURE = pathToFileURL(path.join(import.meta.dirname, "fsf-fixture.ts")).href;

// Plain JavaScript on purpose: String.raw keeps the script's own escapes (\n) as written.
const SCRIPT = String.raw`#!/usr/bin/env node
(async () => {
  const fs = await import("node:fs");
  const net = await import("node:net");
  const { spawn } = await import("node:child_process");
  const FAILURES = ${JSON.stringify(FAKE_SSH_FAILURES)};
  const ASKPASS = ${JSON.stringify(ASKPASS_SCENARIOS)};
  const REMOTE = ${JSON.stringify(REMOTE_SCENARIOS)};
  const args = process.argv.slice(2);
  const scenario = process.env.FAKE_SSH_SCENARIO || "ok";
  const log = (entry) => {
    if (process.env.FAKE_SSH_LOG) fs.appendFileSync(process.env.FAKE_SSH_LOG, JSON.stringify({ args, ...entry }) + "\n");
  };
  const readStdin = () => new Promise((resolve) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (text += chunk));
    process.stdin.on("end", () => resolve(text));
    process.stdin.on("error", () => resolve(text));
  });
  const L = args.indexOf("-L");
  const dashdash = args.indexOf("--");
  const remoteCommand = dashdash >= 0 ? args.slice(dashdash + 2) : [];
  if (scenario.startsWith("askpass-")) {
    const spec = ASKPASS[scenario];
    const canAsk = !args.includes("BatchMode=yes") && process.env.SSH_ASKPASS_REQUIRE === "force" && Boolean(process.env.SSH_ASKPASS);
    const ask = () =>
      new Promise((resolve) => {
        const env = { ...process.env };
        if (spec.hint) env.SSH_ASKPASS_PROMPT = spec.hint;
        else delete env.SSH_ASKPASS_PROMPT;
        const child = spawn(process.env.SSH_ASKPASS, [spec.prompt], { env, stdio: ["ignore", "pipe", "inherit"] });
        let out = "";
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk) => (out += chunk));
        child.on("error", () => resolve(null));
        child.on("close", (code) => resolve(code === 0 ? out.replace(/\n$/, "") : null));
      });
    if (scenario === "askpass-hostkey-changed") {
      // ssh never asks about a changed key. This run asks anyway, to show that the desktop gives no accept
      // for it, and then fails the way ssh does.
      if (canAsk) await ask();
      log({});
      process.stderr.write(FAILURES["hostkey-changed"]);
      process.exitCode = 255;
      return;
    }
    // Real ssh cannot ask under BatchMode=yes, and cannot ask without SSH_ASKPASS_REQUIRE=force.
    if (!canAsk) {
      log({});
      process.stderr.write("fake-user@box: Permission denied (password).\n");
      process.exitCode = 255;
      return;
    }
    const answer = await ask();
    if (answer !== spec.accept) {
      log({});
      if (spec.hostKey) process.stderr.write("Host key verification failed.\n");
      else process.stderr.write("fake-user@box: Permission denied (password).\n");
      process.exitCode = 255;
      return;
    }
  }
  if (L >= 0 && remoteCommand.length > 0) {
    log({});
    const [, local, , remote] = args[L + 1].split(":");
    const server = net.createServer((client) => {
      const upstream = net.connect(Number(remote), "127.0.0.1");
      client.on("error", () => upstream.destroy());
      upstream.on("error", () => client.destroy());
      client.pipe(upstream);
      upstream.pipe(client);
    });
    server.listen(Number(local), "127.0.0.1", () => {
      process.stderr.write("fake-ssh: forwarding 127.0.0.1:" + local + " -> 127.0.0.1:" + remote + "\n");
    });
    // ssh's own answer to a forward it cannot bind (ExitOnForwardFailure=yes): its message, then exit 255.
    server.on("error", (error) => {
      process.stderr.write("bind [127.0.0.1]:" + local + ": " + (error.code === "EADDRINUSE" ? "Address already in use" : error.message) + "\n");
      process.exit(255);
    });
    const child = spawn("/bin/sh", ["-c", remoteCommand.join(" ")], {
      env: { PATH: process.env.FAKE_SSH_REMOTE_PATH || "", HOME: process.env.FAKE_SSH_REMOTE_HOME || "", LANG: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const answer = process.env.FAKE_SSH_ANSWER;
    let answered = false;
    let dropped = false;
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      if (answer && !answered && String(chunk).includes("FSF-ASK")) {
        answered = true;
        child.stdin.write(answer + "\n");
      }
    });
    child.stderr.pipe(process.stderr);
    child.stdin.on("error", () => {});
    process.stdin.pipe(child.stdin);
    // net.Server has no closeAllConnections (that is http.Server's): track the sockets and destroy them.
    const sockets = new Set();
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    const end = () => {
      server.close();
      for (const socket of sockets) socket.destroy();
      process.stdin.unpipe(child.stdin);
      process.stdin.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGHUP");
      child.stdin.end();
    };
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
      process.on(sig, () => {
        end();
        process.exit();
      });
    }
    if (scenario === "drop-after-ms") {
      setTimeout(() => {
        dropped = true;
        process.stderr.write("Connection to box closed by remote host.\n");
        end();
      }, Number(process.env.FAKE_SSH_DROP_MS || 300));
    }
    child.on("exit", (code) => {
      end();
      process.exitCode = dropped ? 255 : (code ?? 1);
    });
    return;
  }
  if (L >= 0) {
    log({});
    const [, local, , remote] = args[L + 1].split(":");
    const server = net.createServer((client) => {
      const upstream = net.connect(Number(remote), "127.0.0.1");
      client.on("error", () => upstream.destroy());
      upstream.on("error", () => client.destroy());
      client.pipe(upstream);
      upstream.pipe(client);
    });
    server.listen(Number(local), "127.0.0.1", () => {
      process.stdout.write("fake-ssh: forwarding 127.0.0.1:" + local + " -> 127.0.0.1:" + remote + "\n");
    });
    server.on("error", (error) => {
      process.stderr.write("bind [127.0.0.1]:" + local + ": " + (error.code === "EADDRINUSE" ? "Address already in use" : error.message) + "\n");
      process.exit(255);
    });
    if (scenario === "drop-after-ms") {
      setTimeout(() => {
        process.stderr.write("Connection to box closed by remote host.\n");
        process.exit(255);
      }, Number(process.env.FAKE_SSH_DROP_MS || 300));
    }
    setInterval(() => {}, 1 << 30);
    return;
  }
  if (scenario === "hang") {
    log({});
    setInterval(() => {}, 1 << 30);
    return;
  }
  if (FAILURES[scenario]) {
    log({});
    process.stderr.write(FAILURES[scenario]);
    process.exitCode = 255;
    return;
  }
  if (REMOTE.includes(scenario)) {
    const input = await readStdin();
    log({ stdin: input });
    if (scenario === "remote-silent") return;
    const at = args.indexOf("sh");
    const child = spawn("/bin/sh", at < 0 ? [] : args.slice(at + 1), {
      env: { PATH: process.env.FAKE_SSH_REMOTE_PATH || "", HOME: process.env.FAKE_SSH_REMOTE_HOME || "", LANG: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdout.pipe(process.stdout);
    child.stderr.pipe(process.stderr);
    child.stdin.end(input);
    child.on("error", (error) => {
      process.stderr.write("fake-ssh: " + error.message + "\n");
      process.exitCode = 1;
    });
    child.on("close", (code) => {
      process.exitCode = code ?? 1;
    });
    return;
  }
  log({});
  process.stderr.write("fake-ssh: unknown scenario " + scenario + "\n");
  process.exitCode = 2;
})();
`;

/** The fake ssh script's text. */
export function fakeSshSource(): string {
  return SCRIPT;
}

/** Writes `ssh` (and a `node` link, so an isolated PATH still runs it) into dir. Returns the ssh path. */
export function writeFakeSsh(dir: string): string {
  mkdirSync(dir, { recursive: true });
  try {
    symlinkSync(process.execPath, path.join(dir, "node"));
  } catch {
    /* exists */
  }
  const file = path.join(dir, "ssh");
  writeFileSync(file, SCRIPT);
  chmodSync(file, 0o755);
  return file;
}

const shq = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;
const TOOLS = ["cp", "chmod", "dirname", "ln", "mkdir", "nohup", "sh", "sleep", "tail"];

/** A fake FSF package's `bin/fsf.mjs`: serves the FSF fixture with hello, or dies at once. */
function fakeFsfSource(mode: "ok" | "broken"): string {
  if (mode === "broken") return `#!${process.execPath}\nconsole.error("boom: the fake FSF could not start");\nprocess.exit(3);\n`;
  return `#!${process.execPath}
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]);
const { startFixture } = await import(${JSON.stringify(FIXTURE)});
fs.appendFileSync(path.join(process.env.HOME || "", ".fake-fsf-pids"), process.pid + "\\n");
await startFixture({ name: "fake remote FSF", port, hello: { name: "First Steps Forward", version: "0.2.1" } });
console.log("fsf: ready on http://127.0.0.1:" + port);
setInterval(() => {}, 1 << 30);
`;
}

const PACKAGE = "@dezignerdrugz/first-steps-forward";

/** Writes a global npm package layout under prefix and links `fsf` into linkDir. */
function installFsf(prefix: string, linkDir: string, mode: "ok" | "broken"): void {
  const pkg = path.join(prefix, "lib", "node_modules", PACKAGE);
  mkdirSync(path.join(pkg, "bin"), { recursive: true });
  writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: PACKAGE, version: "0.2.1" }));
  writeFileSync(path.join(pkg, "bin", "fsf.mjs"), fakeFsfSource(mode));
  chmodSync(path.join(pkg, "bin", "fsf.mjs"), 0o755);
  mkdirSync(linkDir, { recursive: true });
  symlinkSync(path.join(pkg, "bin", "fsf.mjs"), path.join(linkDir, "fsf"));
}

/** A fake npm: `npm i -g` installs the fake package into the prefix, or fails like a root-owned prefix. */
function writeNpm(bin: string, prefix: string, mode: "install" | "eacces"): void {
  const pkg = path.join(prefix, "lib", "node_modules", PACKAGE);
  const tpl = path.join(prefix, "tpl");
  const body =
    mode === "eacces"
      ? `echo "npm error code EACCES" >&2\necho "npm error syscall mkdir" >&2\necho "npm error path ${prefix}/lib/node_modules" >&2\nexit 1\n`
      : `case "$*" in *"i -g"*) ;; *) echo "fake npm: only npm i -g is faked" >&2; exit 2 ;; esac\n` +
        `mkdir -p ${shq(path.join(pkg, "bin"))} && cp ${shq(path.join(tpl, "package.json"))} ${shq(path.join(pkg, "package.json"))}` +
        ` && cp ${shq(path.join(tpl, "fsf.mjs"))} ${shq(path.join(pkg, "bin", "fsf.mjs"))} && chmod 755 ${shq(path.join(pkg, "bin", "fsf.mjs"))}` +
        ` && ln -sf ${shq(path.join(pkg, "bin", "fsf.mjs"))} ${shq(path.join(bin, "fsf"))}\n` +
        `echo "added 1 package"\n`;
  mkdirSync(tpl, { recursive: true });
  writeFileSync(path.join(tpl, "package.json"), JSON.stringify({ name: PACKAGE, version: "0.2.1" }));
  writeFileSync(path.join(tpl, "fsf.mjs"), fakeFsfSource("ok"));
  const file = path.join(bin, "npm");
  writeFileSync(file, `#!/bin/sh\n${body}`);
  chmodSync(file, 0o755);
}

function linkTools(bin: string): void {
  for (const name of TOOLS) {
    const found = ["/usr/bin", "/bin"].map((dir) => path.join(dir, name)).find((file) => existsSync(file));
    if (found) symlinkSync(found, path.join(bin, name));
  }
}

function linkNode(dir: string): void {
  mkdirSync(dir, { recursive: true });
  symlinkSync(process.execPath, path.join(dir, "node"));
}

/** A `node` that reports v20.11.0 for `-p process.version` and is the real Node for everything else. */
function linkOldNode(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "node");
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = "-p" ]; then echo v20.11.0; exit 0; fi\nexec ${shq(process.execPath)} "$@"\n`);
  chmodSync(file, 0o755);
}

/**
 * Builds the fake remote box for `scenario` under root/remote and returns the env for runSsh: the
 * ssh run's own PATH (the fake ssh's bin, `sshBinDir`) plus the remote PATH and HOME the fake ssh
 * gives the remote shell. A scenario that is not a remote scenario still gets an empty box.
 */
export function remoteEnv(root: string, scenario: string, sshBinDir: string, extra: Record<string, string> = {}): Record<string, string> {
  const remote = path.join(root, "remote");
  const home = path.join(remote, "home");
  const bin = path.join(remote, "bin");
  const prefix = path.join(remote, "prefix");
  mkdirSync(home, { recursive: true });
  mkdirSync(bin, { recursive: true });
  linkTools(bin);
  const nvmDir = path.join(home, ".nvm", "versions", "node", `v${process.versions.node}`);
  const nvmBin = path.join(nvmDir, "bin");
  switch (scenario) {
    case "ok":
    case "port-taken":
    case "askpass-password":
    case "askpass-passphrase":
    case "askpass-mfa-text":
    case "askpass-hostkey":
      linkNode(bin);
      installFsf(prefix, bin, "ok");
      break;
    case "node-via-nvm":
      linkNode(nvmBin);
      installFsf(nvmDir, nvmBin, "ok");
      mkdirSync(path.join(home, ".nvm"), { recursive: true });
      writeFileSync(path.join(home, ".nvm", "nvm.sh"), `PATH=${shq(nvmBin)}:"$PATH"\nexport PATH\n`);
      break;
    case "old-node":
      linkOldNode(bin);
      installFsf(prefix, bin, "ok");
      break;
    case "fsf-missing":
      linkNode(bin);
      writeNpm(bin, prefix, "install");
      break;
    case "npm-eacces":
      linkNode(bin);
      writeNpm(bin, prefix, "eacces");
      break;
    case "start-timeout":
      linkNode(bin);
      installFsf(prefix, bin, "broken");
      break;
    default:
      break; // no-node, remote-silent: nothing on the remote PATH
  }
  return {
    PATH: sshBinDir,
    FAKE_SSH_SCENARIO: scenario,
    FAKE_SSH_REMOTE_HOME: home,
    FAKE_SSH_REMOTE_PATH: bin,
    ...extra,
  };
}

/** Kills the fake remote FSF processes this test started, by the pids they wrote (never by name). */
export function stopRemoteFsf(root: string): void {
  const file = path.join(root, "remote", "home", ".fake-fsf-pids");
  if (!existsSync(file)) return;
  for (const pid of readFileSync(file, "utf8").split(/\s+/).map(Number).filter(Boolean)) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}
