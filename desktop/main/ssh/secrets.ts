// What FSF Desktop keeps for an SSH address on this computer (Phase 5): a remembered password, and FSF's own
// ed25519 key pair. Every entry is keyed by the address key (args.ts sshSecretKey), not by the server entry, so
// removing a server from the rail keeps them and adding the same address again uses them. The password is
// encrypted with the device-key store's Encryptor (Electron's safeStorage), so a keyring that stores plain text
// (Linux `basic_text`) refuses it, the same rule as the paired-device key. The key files are `<dir>/key-<hash>`
// (0600) and `<dir>/key-<hash>.pub`, in `<dir>` (0700); the hash keeps `@` and `:` out of file names (Windows).
// Nothing here logs, and no secret goes in an argv or env: ssh-keygen gets its arguments as an array, with an
// empty passphrase.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawn } from "cross-spawn";
import type { Encryptor } from "../pairing/credentials.ts";
import { keygenArgs } from "./args.ts";

type FileShape = { version: 1; passwords: Record<string, string>; keyReady: string[] };

export const REMEMBER_REFUSED =
  "This computer's keyring stores passwords in plain text (Linux basic_text), so FSF Desktop won't remember one. Set up a system keyring to remember it.";

export class SshSecrets {
  readonly #dir: string;
  readonly #encryptor: Encryptor;
  readonly #file: string;
  #passwords: Record<string, string> = {};
  #keyReady = new Set<string>();

  constructor(dir: string, encryptor: Encryptor) {
    this.#dir = dir;
    this.#encryptor = encryptor;
    this.#file = path.join(dir, "secrets.json");
    try {
      const data = JSON.parse(readFileSync(this.#file, "utf8")) as Partial<FileShape>;
      if (data.passwords && typeof data.passwords === "object") this.#passwords = { ...data.passwords };
      if (Array.isArray(data.keyReady)) this.#keyReady = new Set(data.keyReady.filter((v): v is string => typeof v === "string"));
    } catch {
      /* no file yet, or unreadable: nothing is remembered */
    }
  }

  /** Whether a password can be remembered on this computer. False on Linux `basic_text`. */
  get canRemember(): boolean {
    return this.#encryptor.usable;
  }

  /** The reason the Remember box is disabled, or null when it works. */
  get rememberNote(): string | null {
    return this.canRemember ? null : REMEMBER_REFUSED;
  }

  #write(): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.#file}.${process.pid}.tmp`;
    const data: FileShape = { version: 1, passwords: this.#passwords, keyReady: [...this.#keyReady] };
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.#file);
  }

  /** The remembered password for this address, read and decrypted now. Null when none, or it can't be read. */
  password(key: string): string | null {
    const cipher = this.#passwords[key];
    if (!cipher || !this.canRemember) return null;
    try {
      return this.#encryptor.decrypt(cipher);
    } catch {
      return null;
    }
  }

  hasPassword(key: string): boolean {
    return Object.hasOwn(this.#passwords, key);
  }

  /** Remembers the password. False when the keyring can't keep it (nothing is written then). */
  savePassword(key: string, password: string): boolean {
    if (!this.canRemember) return false;
    try {
      this.#passwords[key] = this.#encryptor.encrypt(password);
      this.#write();
      return true;
    } catch {
      delete this.#passwords[key];
      return false;
    }
  }

  forgetPassword(key: string): void {
    if (!Object.hasOwn(this.#passwords, key)) return;
    delete this.#passwords[key];
    this.#write();
  }

  /** The private key file for an address key (args.ts sshSecretKey). The name is a hash of the key. */
  keyFile(key: string): string {
    if (!key) throw new Error("An address key is needed to name a key file.");
    return path.join(this.#dir, `key-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`);
  }

  /** True once the server accepted FSF's key (the setup line went in). Connects then add `-i <key>`. */
  keyReady(key: string): boolean {
    return this.#keyReady.has(key) && existsSync(this.keyFile(key));
  }

  markKeyReady(key: string): void {
    this.#keyReady.add(key);
    this.#write();
  }

  /**
   * Creates FSF's key pair for an address if there is none (an existing pair is reused, so a repeat setup
   * sends the same line). Resolves with the public key line. ssh-keygen runs as an argv array, no passphrase.
   */
  async ensureKey(key: string): Promise<string> {
    const file = this.keyFile(key);
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    chmodSync(this.#dir, 0o700);
    if (!existsSync(file) || !existsSync(`${file}.pub`)) {
      rmSync(file, { force: true });
      rmSync(`${file}.pub`, { force: true });
      await runKeygen(keygenArgs(file));
      chmodSync(file, 0o600);
    }
    return readFileSync(`${file}.pub`, "utf8");
  }

  /** The public key line FSF added on the server, once key sign-in is set up. Null otherwise. */
  publicKeyLine(key: string): string | null {
    if (!this.keyReady(key)) return null;
    try {
      return readFileSync(`${this.keyFile(key)}.pub`, "utf8").trim() || null;
    } catch {
      return null;
    }
  }

  /** Deletes the local key files. The line on the server stays; the caller says so. */
  forgetKey(key: string): void {
    const file = this.keyFile(key);
    rmSync(file, { force: true });
    rmSync(`${file}.pub`, { force: true });
    if (this.#keyReady.delete(key)) this.#write();
  }
}

/** Runs ssh-keygen with the given argv (no shell). Rejects with its exit code, or that it was not found. */
function runKeygen(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ssh-keygen", args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    child.stderr?.setEncoding("utf8");
    child.stderr?.resume();
    child.on("error", (error: NodeJS.ErrnoException) =>
      reject(new Error(error.code === "ENOENT" ? "ssh-keygen was not found, so FSF Desktop can't make a key." : `ssh-keygen could not run: ${error.message}`)),
    );
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ssh-keygen failed (exit ${code ?? "none"}).`))));
  });
}
