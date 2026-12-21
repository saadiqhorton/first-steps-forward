// SSH servers, end to end: `me@box` goes through a fake ssh (desktop/test/fixtures/fake-ssh.ts) that really
// forwards to a fake remote FSF on an ephemeral port (FSF_DESKTOP_SSH_REMOTE_PORT, never 3100). Covers the
// connect, the install question (yes and no), the password prompt answered in the app, and what Remove and
// Forget delete on this computer. Phase 4 and 5 of docs/superpowers/plans/2026-12-19-fsf-ssh-hosts.md.
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { deadPort } from "../test/fixtures/fsf-fixture.ts";
import { remoteEnv, stopRemoteFsf, writeFakeSsh } from "../test/fixtures/fake-ssh.ts";
import { connectByAddress, launch, tmpRoot, type Launched } from "./helpers.ts";

const SERVER_URL = /^http:\/\/127\.0\.0\.1:\d+\//;
const hasTool = (name: string) => (process.env["PATH"] ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, name)));

type Run = { args: string[]; stdin?: string };

/** Starts the app with the fake ssh first on PATH and a fake remote box for `scenario`. */
async function sshLaunch(scenario: string): Promise<Launched & { log: string; remote: string }> {
  const root = tmpRoot();
  const sshDir = path.join(root, "ssh-bin");
  writeFakeSsh(sshDir);
  const log = path.join(root, "ssh.log");
  const remotePort = await deadPort();
  // remoteEnv() carries a PATH for the fake remote shell; the app keeps its own PATH and gets the fake ssh first.
  const { PATH: _remotePath, ...remote } = remoteEnv(root, scenario, sshDir, { FAKE_SSH_LOG: log });
  const launched = await launch({
    root,
    pathFirst: [sshDir],
    env: { ...remote, FSF_DESKTOP_SSH_REMOTE_PORT: String(remotePort) },
  });
  return { ...launched, log, remote: path.join(root, "remote") };
}

/** Stops the fake remote FSF this test started (by the pids it wrote), then the app and its folder. */
async function finish(l: Launched): Promise<void> {
  stopRemoteFsf(l.root);
  await l.close();
}

function runs(log: string): Run[] {
  try {
    return readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Run);
  } catch {
    return [];
  }
}

/** The server view: the window the tunnel's forwarded origin loads in. */
async function sshPage(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().some((w) => SERVER_URL.test(w.url())), { timeout: 45_000 }).toBe(true);
  return app.windows().find((w) => SERVER_URL.test(w.url())) as Page;
}

/** Key files FSF Desktop made for this address: `key-<hash>` (the private key) and its `.pub`, in userData/ssh. */
function keyFiles(root: string): string[] {
  try {
    return readdirSync(path.join(root, "u", "ssh")).filter((f) => f.startsWith("key-"));
  } catch {
    return [];
  }
}

/** Types the password into ssh's prompt in the app and signs in. */
async function signInWithPassword(shell: Page, password: string): Promise<void> {
  const ask = shell.locator('[data-role="ssh-ask"]');
  await expect(ask).toBeVisible({ timeout: 45_000 });
  await expect(ask.locator('[data-role="ssh-ask-text"]')).toContainText("password");
  await ask.locator("#sa-in").fill(password);
  await ask.getByRole("button", { name: "Sign in" }).click();
  await expect(ask).toBeHidden();
}

test("me@box connects through the fake ssh, and the page loads through the forward", async () => {
  const l = await sshLaunch("ok");
  try {
    await connectByAddress(l.shell, "me@box");
    const page = await sshPage(l.app);
    await expect(page.locator("#name")).toHaveText("fake remote FSF");
    const ssh = runs(l.log);
    expect(ssh.some((r) => r.args.includes("-L") && r.args.includes("--") && r.args.includes("me@box"))).toBe(true);
    expect(ssh.some((r) => r.args.some((a) => /StrictHostKeyChecking=no/i.test(a)))).toBe(false);
  } finally {
    await finish(l);
  }
});

test("install: yes installs FSF on the box and the page loads", async () => {
  const l = await sshLaunch("fsf-missing");
  try {
    await connectByAddress(l.shell, "me@box");
    const confirm = l.shell.locator('[data-role="confirm"]');
    await expect(confirm).toBeVisible({ timeout: 45_000 });
    await expect(confirm.locator("#cf-t")).toHaveText("Install FSF on me@box?");
    await confirm.getByRole("button", { name: "Install", exact: true }).click();
    const page = await sshPage(l.app);
    await expect(page.locator("#name")).toHaveText("fake remote FSF");
    expect(existsSync(path.join(l.remote, "bin", "fsf"))).toBe(true);
  } finally {
    await finish(l);
  }
});

test("install: no installs nothing and no server window opens", async () => {
  const l = await sshLaunch("fsf-missing");
  try {
    await connectByAddress(l.shell, "me@box");
    const confirm = l.shell.locator('[data-role="confirm"]');
    await expect(confirm).toBeVisible({ timeout: 45_000 });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    await expect(l.shell.locator('[data-role="ssh-progress"]')).toHaveCount(0, { timeout: 20_000 });
    expect(existsSync(path.join(l.remote, "bin", "fsf"))).toBe(false);
    expect(l.app.windows().some((w) => SERVER_URL.test(w.url()))).toBe(false);
  } finally {
    await finish(l);
  }
});

test("password: ssh's prompt is answered in the app, and the page loads", async () => {
  const l = await sshLaunch("askpass-password");
  try {
    await connectByAddress(l.shell, "me@box");
    await signInWithPassword(l.shell, "fake-pass-7731");
    const page = await sshPage(l.app);
    await expect(page.locator("#name")).toHaveText("fake remote FSF");
  } finally {
    await finish(l);
  }
});

test("a failed first SSH connection shows its cause on Home", async () => {
  const l = await sshLaunch("no-node");
  try {
    await connectByAddress(l.shell, "me@box");
    const failure = l.shell.locator('[data-role="ssh-error"]');
    await expect(failure).toBeVisible({ timeout: 45_000 });
    await expect(failure).toContainText("Node.js isn't on PATH");
    expect(l.app.windows().some((w) => SERVER_URL.test(w.url()))).toBe(false);
  } finally {
    await finish(l);
  }
});

test("Remove keeps FSF's key on this computer; Forget deletes it", async () => {
  test.skip(!hasTool("ssh-keygen"), "needs ssh-keygen on PATH");
  const l = await sshLaunch("askpass-password");
  try {
    // Sign in with the password; the Desktop then offers key sign-in. Set it up, so there is a key to keep or delete.
    await connectByAddress(l.shell, "me@box");
    await signInWithPassword(l.shell, "fake-pass-7731");
    await sshPage(l.app);
    const offer = l.shell.locator('[data-role="confirm"]');
    await expect(offer.locator("#cf-t")).toHaveText("Set up key sign-in for me@box?", { timeout: 45_000 });
    await offer.getByRole("button", { name: "Set up", exact: true }).click();
    // Key setup is its own ssh run, so ssh asks for the password again; the answer is not remembered.
    const ask = l.shell.locator('[data-role="ssh-ask"]');
    const done = l.shell.getByText("Key sign-in is set up for me@box.");
    await expect(ask.or(done)).toBeVisible({ timeout: 45_000 });
    if (await ask.isVisible()) await signInWithPassword(l.shell, "fake-pass-7731");
    await expect(done).toBeVisible({ timeout: 45_000 });
    expect(keyFiles(l.root).length).toBeGreaterThan(0);

    // Remove from saved: the entry goes, the key stays.
    await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
    await l.shell.getByRole("button", { name: "Manage me@box" }).click();
    await l.shell.getByRole("menuitem", { name: "Remove from saved" }).click();
    await l.shell.locator('[data-role="confirm"]').getByRole("button", { name: "Remove", exact: true }).click();
    await expect(l.shell.getByRole("button", { name: "Manage me@box" })).toHaveCount(0);
    expect(keyFiles(l.root).length).toBeGreaterThan(0);

    // Connect again by the same address: the saved key is used, so the entry comes back and the key is still there.
    await connectByAddress(l.shell, "me@box");
    await signInWithPassword(l.shell, "fake-pass-7731");
    await sshPage(l.app);

    // Forget: the entry, the saved password and FSF's key files on this computer go.
    await l.shell.getByRole("button", { name: "Home: connect screen" }).click();
    await l.shell.getByRole("button", { name: "Manage me@box" }).click();
    await l.shell.getByRole("menuitem", { name: "Forget this device" }).click();
    await l.shell.locator('[data-role="confirm"]').getByRole("button", { name: "Forget", exact: true }).click();
    await expect.poll(() => keyFiles(l.root).length, { timeout: 20_000 }).toBe(0);
    await expect(l.shell.getByRole("button", { name: "Manage me@box" })).toHaveCount(0);
  } finally {
    await finish(l);
  }
});
