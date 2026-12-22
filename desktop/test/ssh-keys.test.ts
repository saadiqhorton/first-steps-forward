// Phase 5 sign-in on an SSH server: the remembered password, key sign-in setup and later key connects.
// Everything runs against the fake ssh (fixtures/fake-ssh.ts) and its fake remote box. The remote home is
// under the test's own temp folder; nothing touches ~/.ssh, ~/.fsf or the real keyring (a fake Encryptor).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, type SpawnOptions } from "node:child_process";
import test from "node:test";
import { KEY_COMMENT, keygenArgs, sessionArgs, sessionRemoteCommand, sshSecretKey, sshTargetOf, validateKeyLine } from "../main/ssh/args.ts";
import { NODE_FLOOR, SESSION_SCRIPT } from "../main/ssh/ensure.ts";
import { REMEMBERED_REJECTED, SshHosts } from "../main/ssh/hosts.ts";
import { REMEMBER_REFUSED, SshSecrets } from "../main/ssh/secrets.ts";
import { Tunnel, type TunnelStatus } from "../main/ssh/tunnel.ts";
import { ServerStore } from "../main/server-store.ts";
import { ASKPASS_SCENARIOS, remoteEnv, sliceProbe, stopRemoteFsf, writeFakeSsh } from "./fixtures/fake-ssh.ts";
import { fakeKeyring } from "./fixtures/keyring.ts";

const HELPER = path.join(import.meta.dirname, "..", "resources", "fsf-askpass");
/** The key the secrets store uses for `me@box` (the address key, not the server id). */
const BOX = sshSecretKey(sshTargetOf("me@box"));
/** The fixture's password for askpass-password. Only a test that checks secrecy looks for it. */
const SECRET = ASKPASS_SCENARIOS["askpass-password"]?.accept ?? "";
const hasTool = (name: string) => (process.env["PATH"] ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, name)));
const posix = process.platform === "win32" ? { skip: "the askpass helper and fake ssh are POSIX" } : {};
const askpassTools = hasTool("socat") || hasTool("nc") ? {} : { skip: "needs socat or nc on PATH for the askpass helper" };
const keygenTool = hasTool("ssh-keygen") ? {} : { skip: "needs ssh-keygen on PATH" };
const SIGN_IN = { ...posix, ...askpassTools, timeout: 120_000 };
const KEYS = { ...posix, ...askpassTools, ...keygenTool, timeout: 120_000 };

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

async function until(check: () => boolean, label: string, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A fake ssh box for one scenario, with its own temp root, userData and remote home. */
function makeBox(scenario: string) {
  // A short root: the askpass socket's path must stay under the platform limit (see askpass.ts).
  const root = mkdtempSync(path.join(os.tmpdir(), "sk"));
  const bin = writeFakeSsh(path.join(root, "bin"));
  const log = path.join(root, "ssh.log");
  const env = remoteEnv(root, scenario, path.dirname(bin), { FAKE_SSH_LOG: log });
  // The fake ssh is a node script and the askpass helper needs socat: PATH keeps the user's, as ssh would see it.
  env["PATH"] = `${path.dirname(bin)}${path.delimiter}${process.env["PATH"] ?? ""}`;
  const userData = path.join(root, "userData");
  const sshDir = path.join(userData, "ssh");
  return {
    root,
    bin,
    env,
    log,
    userData,
    sshDir,
    askDir: path.join(root, "a"),
    remoteHome: path.join(root, "remote", "home"),
    authorizedKeys: path.join(root, "remote", "home", ".ssh", "authorized_keys"),
    spawns: [] as { args: string[]; env: NodeJS.ProcessEnv }[],
    spawnImpl(command: string, args: readonly string[], options: SpawnOptions) {
      this.spawns.push({ args: [...args], env: options.env ?? {} });
      return spawn(command, [...args], options);
    },
    /** The argv of every ssh run this box saw, in order. */
    argvs(): string[][] {
      return existsSync(this.log)
        ? readFileSync(this.log, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => (JSON.parse(line) as { args: string[] }).args)
        : [];
    },
    secrets(usable = true): SshSecrets {
      return new SshSecrets(this.sshDir, fakeKeyring(usable, usable ? "gnome_libsecret" : "basic_text"));
    },
    done() {
      stopRemoteFsf(root);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

type Box = ReturnType<typeof makeBox>;

/** One sign-in prompt the rail would show, as the test records it. */
type Asked = { kind: string; canRemember: boolean; note?: string };

/** SshHosts over the box. `asked` records each sign-in prompt the rail would show; `online` each connect that came up. */
function hostsFor(box: Box, secrets: SshSecrets, asked: Asked[] = [], online: string[] = []) {
  const store = new ServerStore(box.userData);
  const hosts: SshHosts = new SshHosts({
    store,
    secrets,
    isFreePort: sliceProbe(3200, 3239),
    tunnel: { bin: box.bin, env: box.env, spawnImpl: (c, a, o) => box.spawnImpl(c, a, o) },
    askpass: { helper: HELPER, dir: box.askDir, platform: "linux" },
    onOnline: (id) => online.push(id),
    onChange: (id) => {
      const ask = hosts.statusOf(id)?.ask;
      if (ask) asked.push({ kind: ask.kind, canRemember: ask.canRemember, ...(ask.rememberNote ? { note: ask.rememberNote } : {}) });
    },
  });
  return hosts;
}

/** A tunnel for scenario `ok`: its session is online as soon as the script says hello (the port check is stubbed). */
function onlineTunnel(box: Box, localPort: number, remotePort: number) {
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort,
    remotePort,
    bin: box.bin,
    env: box.env,
    checkHello: async () => true,
    onStatus: (status) => statuses.push(status),
  });
  return { tunnel, statuses };
}

// ---------- pure checks ----------

test("the key line must be one ssh-ed25519 line; anything else is refused before any write", () => {
  const good = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOfakeKeyBody+/= fsf-desktop";
  assert.equal(validateKeyLine(`${good}\n`).ok, true, "the trailing newline ssh-keygen writes is fine");
  for (const bad of [
    "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQ fsf-desktop",
    "ssh-ed25519 AAAA bad;rm -rf x",
    "ssh-ed25519 AAAA fsf\nssh-ed25519 BBBB other",
    "ssh-ed25519 AAAA fsf desktop",
    "ssh-ed25519  AAAA",
    "x ssh-ed25519 AAAA fsf",
    "",
  ])
    assert.equal(validateKeyLine(bad).ok, false, JSON.stringify(bad));
});

test("ssh-keygen gets an argv array: ed25519, no passphrase, FSF's comment, the key file as one word", () => {
  const file = path.join("/data", "ssh", "server-1");
  assert.deepEqual(keygenArgs(file), ["-t", "ed25519", "-N", "", "-C", KEY_COMMENT, "-f", file]);
  assert.throws(() => keygenArgs("-oProxyCommand=x"), /absolute/);
});

test("sessionArgs adds -i <key> before the forward, and only for an absolute key path", () => {
  const key = path.join("/data", "ssh", "server-1");
  const base = { target: "me@box", localPort: 3200, remotePort: 3101, script: SESSION_SCRIPT, nodeFloor: NODE_FLOOR };
  const plain = sessionArgs(base);
  const keyed = sessionArgs({ ...base, identityFile: key });
  assert.equal(plain.includes("-i"), false);
  assert.equal(keyed[keyed.indexOf("-i") + 1], key);
  assert.ok(keyed.indexOf("-i") < keyed.indexOf("-L"));
  assert.equal(keyed.includes("IdentitiesOnly=yes"), false, "the agent and the user's config still apply");
  assert.throws(() => sessionArgs({ ...base, identityFile: "relative/key" }), /absolute/);
});

test("key file names are a hash of the address key: no key can leave the folder, and @ and : never reach a file name", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ssh-keys-id-"));
  try {
    const dir = path.join(root, "ssh");
    const store = new SshSecrets(dir, fakeKeyring(true));
    for (const key of ["../escape", "me@box:22", "askpass", "box:22"]) {
      const file = store.keyFile(key);
      assert.equal(path.dirname(file), dir, JSON.stringify(key));
      assert.match(path.basename(file), /^key-[0-9a-f]{32}$/, JSON.stringify(key));
    }
    assert.notEqual(store.keyFile("me@box:22"), store.keyFile("you@box:22"), "two users get two files");
    assert.notEqual(store.keyFile("me@box:22"), store.keyFile("me@box:2222"), "two ports get two files");
    assert.throws(() => store.keyFile(""), /address key/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------- remember password ----------

test("remember password: typed, kept encrypted once online, used with no dialog on the next connect, and in no argv, env or log", SIGN_IN, async () => {
  const box = makeBox("askpass-password");
  try {
    const secrets = box.secrets(true);
    const asked: Asked[] = [];
    const online: string[] = [];
    const hosts = hostsFor(box, secrets, asked, online);
    const id = await hosts.addTarget("me@box", await freePort());

    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.ask !== undefined, "the password prompt");
    assert.equal(hosts.statusOf(id)?.ask?.kind, "password");
    assert.equal(hosts.statusOf(id)?.ask?.canRemember, true);
    assert.equal(hosts.answerAsk(hosts.statusOf(id)?.ask?.promptId ?? "", SECRET, true), true);
    await until(() => online.length === 1, "the first sign-in");

    assert.equal(secrets.password(BOX), SECRET, "the password is kept once ssh accepted it");
    const onDisk = readFileSync(path.join(box.sshDir, "secrets.json"), "utf8");
    assert.equal(onDisk.includes(SECRET), false, "the file holds ciphertext, never the password");
    assert.equal(onDisk.includes(Buffer.from(SECRET).toString("hex")), false, "nor its hex");

    // The second connect tries the remembered password once, with no dialog.
    hosts.stop(id);
    await until(() => !hosts.isOnline(id), "the stop");
    asked.length = 0;
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => online.length === 2, "the second sign-in");
    assert.deepEqual(asked, [], "no sign-in dialog was shown on the second connect");
    hosts.stopAll();

    // Nothing the secret could travel in: argv, the env given to ssh, the fake's log.
    for (const argv of box.argvs()) assert.equal(argv.some((a) => a.includes(SECRET)), false, "argv");
    for (const spawned of box.spawns) assert.equal(Object.values(spawned.env).some((v) => v?.includes(SECRET)), false, "env");
    assert.equal(readFileSync(box.log, "utf8").includes(SECRET), false, "the fake ssh's log");
  } finally {
    box.done();
  }
});

test("a remembered password the server refuses is deleted at once, and the person is asked again", SIGN_IN, async () => {
  const box = makeBox("askpass-password");
  try {
    const secrets = box.secrets(true);
    const asked: Asked[] = [];
    const hosts = hostsFor(box, secrets, asked);
    const id = await hosts.addTarget("me@box", await freePort());
    secrets.savePassword(BOX, "not-the-password-0000");

    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.state === "error", "the refused password");
    const status = hosts.statusOf(id);
    assert.equal(status?.error?.message, REMEMBERED_REJECTED);
    assert.equal(status?.signIn, true, "the rail offers Sign in");
    assert.equal(secrets.hasPassword(BOX), false, "the refused password is gone");
    assert.equal(asked.some((a) => a.kind === "password"), false, "the wrong password was never a dialog");

    // Sign in again: the person is asked, because nothing is remembered now.
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => asked.some((a) => a.kind === "password"), "the password dialog");
    hosts.stopAll();
  } finally {
    box.done();
  }
});

test("a typed password is kept only when ticked, and on basic_text the box says why and nothing is kept", SIGN_IN, async () => {
  const box = makeBox("askpass-password");
  try {
    // Not ticked: the connect comes online and nothing is kept.
    const asked: Asked[] = [];
    const online: string[] = [];
    const plain = box.secrets(true);
    const hosts = hostsFor(box, plain, asked, online);
    const id = await hosts.addTarget("me@box", await freePort());
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.ask !== undefined, "the prompt");
    hosts.answerAsk(hosts.statusOf(id)?.ask?.promptId ?? "", SECRET);
    await until(() => online.length === 1, "online");
    assert.equal(plain.password(BOX), null, "remember was not ticked: nothing kept");
    hosts.stopAll();

    // basic_text: the box is refused with the reason, and a ticked answer is not kept either.
    const keyless = box.secrets(false);
    assert.equal(keyless.canRemember, false);
    assert.equal(keyless.rememberNote, REMEMBER_REFUSED);
    assert.equal(keyless.savePassword(BOX, SECRET), false);
    const asked2: Asked[] = [];
    const online2: string[] = [];
    const hosts2 = hostsFor(box, keyless, asked2, online2);
    const id2 = await hosts2.addTarget("me@box", await freePort());
    await hosts2.connect(id2, { activate: true, interactive: true });
    await until(() => asked2.length > 0, "the prompt on basic_text");
    assert.deepEqual(asked2[0], { kind: "password", canRemember: false, note: REMEMBER_REFUSED });
    hosts2.answerAsk(hosts2.statusOf(id2)?.ask?.promptId ?? "", SECRET, true);
    await until(() => online2.length === 1, "online on basic_text");
    assert.equal(keyless.hasPassword(BOX), false, "a ticked password is not kept on basic_text");
    assert.equal(existsSync(path.join(box.sshDir, "secrets.json")), false, "nothing is written");
    hosts2.stopAll();
  } finally {
    box.done();
  }
});

test("Forget deletes the remembered password and FSF's key files, and leaves the line on the server", KEYS, async () => {
  const box = makeBox("askpass-password");
  try {
    const secrets = box.secrets(true);
    const hosts = hostsFor(box, secrets);
    const id = await hosts.addTarget("me@box", await freePort());
    secrets.savePassword(BOX, SECRET);
    const line = (await secrets.ensureKey(BOX)).trim();
    mkdirSync(path.dirname(box.authorizedKeys), { recursive: true });
    writeFileSync(box.authorizedKeys, `${line}\n`);
    secrets.markKeyReady(BOX);
    assert.equal(hosts.keyLineOf(id), line, "the confirm can show the line to remove by hand");

    await hosts.remove(id, { forget: true, clearPartition: async () => undefined });

    assert.equal(hosts.keyLineOf(id), null, "the saved entry is gone, so there is no line to show");
    assert.equal(secrets.hasPassword(BOX), false);
    assert.equal(existsSync(secrets.keyFile(BOX)), false, "the private key file is gone");
    assert.equal(existsSync(`${secrets.keyFile(BOX)}.pub`), false, "the public key file is gone");
    assert.equal(secrets.keyReady(BOX), false);
    assert.equal(readFileSync(box.authorizedKeys, "utf8"), `${line}\n`, "the remote line is not touched");
  } finally {
    box.done();
  }
});

// ---------- key sign-in setup and later connects ----------

test("key setup: the key goes on stdin, never in argv; the server gets one line; a second setup adds none", KEYS, async () => {
  const box = makeBox("askpass-password");
  try {
    const secrets = box.secrets(true);
    const online: string[] = [];
    const hosts = hostsFor(box, secrets, [], online);
    const remotePort = await freePort();
    const id = await hosts.addTarget("me@box", remotePort);
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.ask !== undefined, "the password prompt");
    hosts.answerAsk(hosts.statusOf(id)?.ask?.promptId ?? "", SECRET);
    await until(() => online.length === 1, "online");
    assert.equal(hosts.statusOf(id)?.keyOffer, true, "after a password sign-in, the key setup is offered");

    assert.deepEqual(await hosts.setUpKey(id), { ok: true, result: "added" });
    const pub = readFileSync(`${secrets.keyFile(BOX)}.pub`, "utf8").trim();
    assert.equal(readFileSync(box.authorizedKeys, "utf8"), `${pub}\n`, "the server has the line, once");
    assert.equal(secrets.keyReady(BOX), true);
    assert.equal(hosts.statusOf(id)?.keyOffer, undefined, "no offer once the key is on the server");

    assert.deepEqual(await hosts.setUpKey(id), { ok: true, result: "present" });
    assert.equal(readFileSync(box.authorizedKeys, "utf8"), `${pub}\n`, "a second setup adds no duplicate");

    // The key body is in no argv. The command is the constant session command for this port.
    const keyBody = pub.split(" ")[1] ?? "";
    const expectedCommand = sessionRemoteCommand({ script: SESSION_SCRIPT, remotePort, nodeFloor: NODE_FLOOR });
    assert.ok(box.argvs().length > 0);
    for (const argv of box.argvs()) {
      assert.equal(argv.some((a) => a.includes(keyBody)), false, "the public key is in argv");
      assert.equal(argv.at(-1), expectedCommand, "the remote command is the constant session command");
    }
    hosts.stopAll();
  } finally {
    box.done();
  }
});

test("key setup refuses a line that is not an ssh-ed25519 key, and writes nothing", { ...posix, timeout: 60_000 }, async () => {
  const box = makeBox("ok");
  try {
    const { tunnel, statuses } = onlineTunnel(box, await freePort(), await freePort());
    tunnel.start();
    await until(() => statuses.some((s) => s.state === "online"), "online");
    for (const bad of ["ssh-rsa AAAAB3 fsf", "ssh-ed25519 AAAA bad;rm -rf x", "ssh-ed25519 AAAA fsf\nssh-ed25519 BBBB other"]) {
      const result = await tunnel.installKey(bad);
      assert.equal(result.ok, false, JSON.stringify(bad));
    }
    assert.equal(existsSync(box.authorizedKeys), false, "nothing was written to the server");
    tunnel.stop();
  } finally {
    box.done();
  }
});

test("a later connect adds -i <key>, and drops a remembered password once the key works", KEYS, async () => {
  const box = makeBox("ok");
  try {
    const secrets = box.secrets(true);
    const online: string[] = [];
    const hosts = hostsFor(box, secrets, [], online);
    const id = await hosts.addTarget("me@box", await freePort());
    secrets.savePassword(BOX, SECRET);
    await secrets.ensureKey(BOX);
    secrets.markKeyReady(BOX);

    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => online.length === 1, "online with the key");
    const session = box.argvs().at(-1) ?? [];
    assert.equal(session[session.indexOf("-i") + 1], secrets.keyFile(BOX), "the connect used the key file");
    assert.ok(session.indexOf("-i") < session.indexOf("--"));
    assert.equal(secrets.hasPassword(BOX), false, "the key works without a password, so the password is dropped");
    hosts.stopAll();
  } finally {
    box.done();
  }
});
