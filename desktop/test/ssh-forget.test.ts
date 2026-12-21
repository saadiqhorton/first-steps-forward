// Remove from rail and Forget for an SSH server (Phase 7), through SshHosts and the fake ssh. Both stop the
// tunnel, delete the saved entry and free its local port. The remembered password and FSF's key files belong
// to the SSH address (user@host:port), not to the entry: Remove keeps them, so adding the same address again
// uses them; Forget deletes them. Neither action runs ssh against the remote box (no new ssh process is spawned).
// The web session clear is Electron's, so it is only checked by the callback's call count here.
import assert from "node:assert/strict";
import { spawn, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sshSecretKey, sshTargetOf } from "../main/ssh/args.ts";
import { ServerStore } from "../main/server-store.ts";
import { SshHosts } from "../main/ssh/hosts.ts";
import { SshSecrets } from "../main/ssh/secrets.ts";
import { sshForgetText, sshRemoveText, SSH_UNINSTALL_LINE } from "../renderer/src/sshRemoveText.ts";
import { ASKPASS_SCENARIOS, remoteEnv, sliceProbe, stopRemoteFsf, writeFakeSsh } from "./fixtures/fake-ssh.ts";
import { fakeKeyring } from "./fixtures/keyring.ts";

const HELPER = path.join(import.meta.dirname, "..", "resources", "fsf-askpass");
const posix = process.platform === "win32" ? { skip: "the askpass helper and fake ssh are POSIX" } : {};
const hasTool = (name: string) => (process.env["PATH"] ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, name)));
const askpassTools = hasTool("socat") || hasTool("nc") ? {} : { skip: "needs socat or nc on PATH for the askpass helper" };
/** The address every test uses, and the key the secrets store keeps its password and key files under. */
const ADDR = sshSecretKey(sshTargetOf("me@box"));
/** The password the fake box accepts in the `askpass-password` scenario. */
const SECRET = ASKPASS_SCENARIOS["askpass-password"]?.accept ?? "";
const PRIVATE_KEY_TEXT = "fake private key";

/** A free loopback port (listen on 0, read it, close). Never 3100. */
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

/** True when nothing on this machine listens on the port (a listen attempt succeeds). */
function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function until(check: () => boolean | Promise<boolean>, label: string, ms = 90_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * One fake box, a saved-server file and a secrets folder, all under a temp dir. `scenario` is the fake
 * box's behaviour (`ok`: fsf installed, not running; `askpass-password`: asks for SECRET). Every ssh
 * process the Desktop starts is recorded in `spawns`, with its argv and env.
 */
function makeBox(scenario: string) {
  // A short root: the askpass socket's path must stay under the platform limit (see askpass.ts).
  const root = mkdtempSync(path.join(os.tmpdir(), "sf"));
  const bin = writeFakeSsh(path.join(root, "bin"));
  const log = path.join(root, "ssh.log");
  const env = remoteEnv(root, scenario, path.dirname(bin), { FAKE_SSH_LOG: log });
  // The askpass helper needs socat, so PATH keeps the user's, as ssh would see it.
  env["PATH"] = `${path.dirname(bin)}${path.delimiter}${process.env["PATH"] ?? ""}`;
  const spawns: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const store = new ServerStore(path.join(root, "userData"));
  const secrets = new SshSecrets(path.join(root, "ssh"), fakeKeyring(true));
  const hosts = new SshHosts({
    store,
    secrets,
    isFreePort: sliceProbe(3280, 3319),
    tunnel: {
      bin,
      env,
      spawnImpl: (command, args, options: SpawnOptions) => {
        spawns.push({ args: [...args], env: options.env ?? {} });
        return spawn(command, [...args], options);
      },
    },
    askpass: { helper: HELPER, dir: path.join(root, "a"), platform: "linux" },
    onOnline: () => undefined,
    onChange: () => undefined,
  });
  return {
    root,
    log,
    store,
    secrets,
    hosts,
    spawns,
    /** Every ssh process started so far. Remove and Forget must add none. */
    sshRuns: () => spawns.length,
    /** Writes FSF's key pair for the address and marks the server as accepting it (a set-up key). */
    setUpKeyFiles() {
      mkdirSync(path.dirname(secrets.keyFile(ADDR)), { recursive: true, mode: 0o700 });
      writeFileSync(secrets.keyFile(ADDR), `${PRIVATE_KEY_TEXT}\n`, { mode: 0o600 });
      writeFileSync(`${secrets.keyFile(ADDR)}.pub`, "ssh-ed25519 AAAAFAKE fsf-desktop\n");
      secrets.markKeyReady(ADDR);
    },
    done() {
      hosts.stopAll();
      stopRemoteFsf(root);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

type Box = ReturnType<typeof makeBox>;

/** A connected server with FSF's key and a remembered password on this computer, ready for Remove or Forget. */
async function connectedWithSecrets(box: Box) {
  const id = await box.hosts.addTarget("me@box", await freePort());
  await box.hosts.connect(id, { activate: true });
  await until(() => box.hosts.isOnline(id), "the tunnel to come online");
  const transport = box.store.get(id)?.transport;
  assert.equal(transport?.kind, "ssh");
  const localPort = transport?.kind === "ssh" ? transport.localPort : 0;
  box.secrets.savePassword(ADDR, "remembered-password");
  box.setUpKeyFiles();
  return { id, localPort };
}

/**
 * Adds the address and connects it the way the person does (interactive). The key and password are already on
 * this computer, so the connect uses them and nobody is asked. Returns the server id.
 */
async function addAndConnect(box: Box, remotePort: number): Promise<string> {
  const id = await box.hosts.addTarget("me@box", remotePort);
  await box.hosts.connect(id, { activate: true, interactive: true });
  await until(() => box.hosts.isOnline(id), "online without a prompt");
  return id;
}

test("Remove from rail stops the tunnel, deletes the entry, frees its port, and keeps the key and the password", { ...posix, timeout: 180_000 }, async () => {
  const box = makeBox("ok");
  try {
    const { id, localPort } = await connectedWithSecrets(box);
    const runs = box.sshRuns();
    let cleared = 0;
    await box.hosts.remove(id, { forget: false, clearPartition: async () => void (cleared += 1) });

    assert.equal(box.hosts.statusOf(id), null, "the tunnel is stopped");
    assert.equal(box.store.get(id), undefined, "the saved entry is deleted");
    await until(() => portIsFree(localPort), "the local port to be released");
    assert.equal(box.secrets.hasPassword(ADDR), true, "the remembered password stays");
    assert.equal(box.secrets.keyReady(ADDR), true, "FSF's key stays ready");
    assert.equal(existsSync(box.secrets.keyFile(ADDR)), true, "the private key file stays");
    assert.equal(existsSync(`${box.secrets.keyFile(ADDR)}.pub`), true, "the public key file stays");
    assert.equal(cleared, 1, "the web session is cleared once");
    assert.equal(box.sshRuns(), runs, "no ssh process was started, so the remote box was not contacted");
  } finally {
    box.done();
  }
});

test("Forget also deletes the remembered password and FSF's key files for the address, and never contacts the remote box", { ...posix, timeout: 180_000 }, async () => {
  const box = makeBox("ok");
  try {
    const { id, localPort } = await connectedWithSecrets(box);
    const runs = box.sshRuns();
    let cleared = 0;
    await box.hosts.remove(id, { forget: true, clearPartition: async () => void (cleared += 1) });

    assert.equal(box.hosts.statusOf(id), null, "the tunnel is stopped");
    assert.equal(box.store.get(id), undefined, "the saved entry is deleted");
    await until(() => portIsFree(localPort), "the local port to be released");
    assert.equal(box.secrets.hasPassword(ADDR), false, "the remembered password is deleted");
    assert.equal(box.secrets.keyReady(ADDR), false, "FSF's key is no longer ready");
    assert.equal(existsSync(box.secrets.keyFile(ADDR)), false, "the private key file is deleted");
    assert.equal(existsSync(`${box.secrets.keyFile(ADDR)}.pub`), false, "the public key file is deleted");
    assert.equal(cleared, 1, "the web session is cleared once");
    assert.equal(box.sshRuns(), runs, "no ssh process was started, so the remote box was not contacted");
  } finally {
    box.done();
  }
});

test("removing a server that was never connected deletes its entry and starts no ssh process", async () => {
  const box = makeBox("ok");
  try {
    const id = await box.hosts.addTarget("me@box", 3100);
    box.secrets.savePassword(ADDR, "remembered-password");
    await box.hosts.remove(id, { forget: false, clearPartition: async () => undefined });
    assert.equal(box.store.get(id), undefined);
    assert.equal(box.secrets.hasPassword(ADDR), true);
    assert.equal(box.sshRuns(), 0);
  } finally {
    box.done();
  }
});

test("Remove, then add the same address again: the key and the remembered password are used, and no secret is printed", { ...posix, ...askpassTools, timeout: 180_000 }, async () => {
  const box = makeBox("askpass-password");
  try {
    const remotePort = await freePort();
    box.secrets.savePassword(ADDR, SECRET);
    box.setUpKeyFiles();
    const first = await addAndConnect(box, remotePort);
    assert.equal(box.hosts.statusOf(first)?.ask, undefined, "the first connect used the saved password");
    await box.hosts.remove(first, { forget: false, clearPartition: async () => undefined });

    const before = box.sshRuns();
    const second = await addAndConnect(box, remotePort);
    assert.notEqual(second, first, "the re-added server is a new entry");
    const runs = box.spawns.slice(before);
    const run = runs.find((r) => r.args.includes("-i"));
    assert.ok(run, "the re-added connect ran ssh with -i");
    assert.equal(run.args[run.args.indexOf("-i") + 1], box.secrets.keyFile(ADDR), "the argv names the address's key file");
    assert.equal(box.secrets.hasPassword(ADDR), true, "the remembered password is still there, since the password was used");

    // The secret is in no argv, no env, no log and no secrets file in plain text.
    for (const run of box.spawns) {
      assert.equal(run.args.join(" ").includes(SECRET), false, "the password is not in an argv");
      assert.equal(run.args.join(" ").includes(PRIVATE_KEY_TEXT), false, "the key body is not in an argv");
      for (const value of Object.values(run.env)) {
        assert.equal(String(value).includes(SECRET), false, "the password is not in an env");
        assert.equal(String(value).includes(PRIVATE_KEY_TEXT), false, "the key body is not in an env");
      }
    }
    assert.equal(existsSync(box.log) && readFileSync(box.log, "utf8").includes(SECRET), false, "the password is not in the fake ssh log");
    assert.equal(readFileSync(path.join(box.root, "ssh", "secrets.json"), "utf8").includes(SECRET), false, "the password is stored encrypted");
  } finally {
    box.done();
  }
});

test("Forget, then add the same address again: no key and no remembered password are used, and sign-in is asked", { ...posix, ...askpassTools, timeout: 180_000 }, async () => {
  const box = makeBox("askpass-password");
  try {
    const remotePort = await freePort();
    box.secrets.savePassword(ADDR, SECRET);
    box.setUpKeyFiles();
    const first = await addAndConnect(box, remotePort);
    await box.hosts.remove(first, { forget: true, clearPartition: async () => undefined });
    assert.equal(box.secrets.hasPassword(ADDR), false);
    assert.equal(box.secrets.keyReady(ADDR), false);

    const before = box.sshRuns();
    const second = await box.hosts.addTarget("me@box", remotePort);
    await box.hosts.connect(second, { activate: true, interactive: true });
    await until(() => box.hosts.statusOf(second)?.ask?.kind === "password", "the password prompt");
    assert.equal(box.hosts.isOnline(second), false, "nothing signed in on its own");
    const runs = box.spawns.slice(before);
    assert.ok(runs.length > 0, "ssh ran for the new connect");
    for (const run of runs) assert.equal(run.args.includes("-i"), false, "no key file is used");

    // Cancel the prompt so the test leaves nothing running.
    box.hosts.answerAsk(box.hosts.statusOf(second)?.ask?.promptId ?? "", null);
  } finally {
    box.done();
  }
});

test("the address key is user, host and port: host case does not change it, user and port do", () => {
  assert.equal(ADDR, "me@box:22");
  assert.equal(sshSecretKey(sshTargetOf("me@BOX")), "me@box:22", "DNS ignores host case");
  assert.notEqual(sshSecretKey(sshTargetOf("Me@box")), ADDR, "a remote username is case-sensitive, so its case is kept");
  assert.equal(sshSecretKey(sshTargetOf("box")), "box:22", "a bare ~/.ssh/config name has no user");
});

test("two users or ports at one host get separate keys and passwords; removing one leaves the others alone", { ...posix, timeout: 60_000 }, async () => {
  const box = makeBox("ok");
  try {
    const you = sshSecretKey(sshTargetOf("you@box"));
    const port = sshSecretKey({ user: "me", host: "box", port: 2222 });
    assert.notEqual(you, ADDR);
    assert.notEqual(port, ADDR);
    assert.notEqual(box.secrets.keyFile(you), box.secrets.keyFile(ADDR), "two users get two key files");
    assert.notEqual(box.secrets.keyFile(port), box.secrets.keyFile(ADDR), "two ports get two key files");

    box.secrets.savePassword(ADDR, "me-password");
    box.secrets.savePassword(you, "you-password");
    box.secrets.savePassword(port, "port-password");
    const id = await box.hosts.addTarget("me@box", 3100);
    await box.hosts.remove(id, { forget: true, clearPartition: async () => undefined });
    assert.equal(box.secrets.password(ADDR), null, "me@box:22 is forgotten");
    assert.equal(box.secrets.password(you), "you-password", "you@box is untouched");
    assert.equal(box.secrets.password(port), "port-password", "me@box:2222 is untouched");
  } finally {
    box.done();
  }
});

test("the Forget confirm names the authorized_keys line to remove by hand and the uninstall command", () => {
  const withKey = sshForgetText("me@box", "ssh-ed25519 AAAAFAKE fsf-desktop");
  assert.equal(withKey.ok, "Forget");
  assert.equal(withKey.danger, true);
  assert.match(withKey.title, /Forget me@box on this computer\?/);
  assert.match(withKey.body, /~\/\.ssh\/authorized_keys on me@box\. Remove this line there by hand: ssh-ed25519 AAAAFAKE fsf-desktop/);
  assert.match(withKey.body, /saved password and FSF's key files for this address/);
  assert.match(withKey.body, /Nothing on me@box changes/);
  assert.ok(withKey.body.includes("`fsf service uninstall`"), "the uninstall command is shown in code");
  assert.ok(withKey.body.endsWith(SSH_UNINSTALL_LINE));

  const noKey = sshForgetText("me@box", null);
  assert.match(noKey.body, /If FSF added a key to ~\/\.ssh\/authorized_keys on me@box, remove that line there by hand\./);
  assert.ok(noKey.body.includes("`fsf service uninstall`"));
});

test("the Remove confirms say the key and password stay for this address, that re-adding uses them, and show the uninstall command", () => {
  for (const title of ["Remove me@box from the rail?", "Remove me@box from saved servers?"]) {
    const spec = sshRemoveText("me@box", title);
    assert.equal(spec.title, title);
    assert.equal(spec.ok, "Remove");
    assert.match(spec.body, /Kept on this computer for this address: FSF's key for me@box and its saved password, if there are any\./);
    assert.match(spec.body, /Adding me@box again by the same address uses them\./);
    assert.match(spec.body, /Nothing on me@box changes/);
    assert.ok(spec.body.includes("`fsf service uninstall`"), "the uninstall command is shown in code");
    assert.doesNotMatch(spec.body, /authorized_keys/, "Remove does not touch the server's authorized_keys");
  }
});
