// Paired-device credentials: { deviceId, key, fingerprint, url } per saved server.
//
// Remember on and a usable keyring: each entry is encrypted (Electron's safeStorage) and
// written to `credentials.json` in userData. Otherwise the credential lives in memory for
// this run only. A keyring that falls back to plain text (Linux `basic_text`) or is missing
// counts as unusable: a key is never written to disk in the clear. Keys are never logged.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isFingerprint } from "./fingerprint.ts";

export type Credential = { deviceId: string; key: string; fingerprint: string; url: string };

/** Encrypts strings for storage on disk. `usable` is false when there is no real keyring. */
export type Encryptor = {
  /** Linux: safeStorage's backend ("gnome_libsecret", "kwallet5", "basic_text" ...); else "os". */
  backend: string;
  usable: boolean;
  encrypt(plain: string): string;
  decrypt(cipherBase64: string): string;
};

export const NO_KEYRING_NOTE = "This computer has no keyring, so you'll be asked again next time.";

export function isCredential(value: unknown): value is Credential {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c["deviceId"] === "string" &&
    /^[0-9a-f]{32}$/.test(c["deviceId"]) &&
    typeof c["key"] === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(c["key"]) &&
    isFingerprint(c["fingerprint"]) &&
    typeof c["url"] === "string" &&
    /^https:\/\/[^/?#]+$/.test(c["url"])
  );
}

/** The `ade_device` cookie / `x-ade-device` header value. */
export const credentialValue = (c: Credential): string => `${c.deviceId}.${c.key}`;

type FileShape = { version: 1; entries: Record<string, string> };

export class CredentialStore {
  readonly file: string;
  readonly #encryptor: Encryptor;
  #memory = new Map<string, Credential>();
  /** Ciphertext of every entry on disk, including ones this run could not decrypt (kept as they are). */
  #raw = new Map<string, string>();

  constructor(dir: string, encryptor: Encryptor) {
    this.file = path.join(dir, "credentials.json");
    this.#encryptor = encryptor;
    this.#load();
  }

  get encryptor(): Encryptor {
    return this.#encryptor;
  }

  #load() {
    let data: Partial<FileShape>;
    try {
      data = JSON.parse(readFileSync(this.file, "utf8")) as Partial<FileShape>;
    } catch {
      return;
    }
    const entries = data.entries && typeof data.entries === "object" ? data.entries : {};
    for (const [id, cipher] of Object.entries(entries)) {
      if (typeof cipher !== "string") continue;
      this.#raw.set(id, cipher);
      if (!this.#encryptor.usable) continue;
      try {
        const parsed: unknown = JSON.parse(this.#encryptor.decrypt(cipher));
        if (isCredential(parsed)) this.#memory.set(id, parsed);
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      } catch {
        /* locked keyring or a foreign entry: keep the ciphertext, treat as unpaired */
      }
    }
  }

  #write() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    const data: FileShape = { version: 1, entries: Object.fromEntries(this.#raw) };
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  /** @returns whether the credential was written to disk (false: memory only, this run) */
  save(id: string, credential: Credential, remember: boolean): { persisted: boolean } {
    this.#memory.set(id, { ...credential });
    if (remember && this.#encryptor.usable) {
      try {
        this.#raw.set(id, this.#encryptor.encrypt(JSON.stringify(credential)));
        this.#write();
        return { persisted: true };
      } catch {
        this.#raw.delete(id);
        return { persisted: false };
      }
    }
    // Not remembered (or not rememberable): an older remembered entry for this server goes too.
    if (this.#raw.delete(id)) this.#write();
    return { persisted: false };
  }

  get(id: string): Credential | undefined {
    const c = this.#memory.get(id);
    return c && { ...c };
  }

  has(id: string): boolean {
    return this.#memory.has(id);
  }

  /** On disk (and so surviving a restart). */
  isRemembered(id: string): boolean {
    return this.#raw.has(id) && this.#memory.has(id);
  }

  /** Drops the credential and the pin it carries, in memory and on disk. */
  forget(id: string): void {
    this.#memory.delete(id);
    if (this.#raw.delete(id)) this.#write();
  }

  /** Forget everything for servers that no longer exist. */
  retainOnly(ids: Iterable<string>): void {
    const keep = new Set(ids);
    for (const id of [...this.#memory.keys()]) if (!keep.has(id)) this.#memory.delete(id);
    let changed = false;
    for (const id of [...this.#raw.keys()])
      if (!keep.has(id)) {
        this.#raw.delete(id);
        changed = true;
      }
    if (changed) this.#write();
  }
}

/** Electron's safeStorage as an Encryptor. `backend` is its selected backend on Linux. */
export function safeStorageEncryptor(safe: {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}, backend: string): Encryptor {
  return {
    backend,
    usable: backend !== "basic_text" && backend !== "unknown" && safe.isEncryptionAvailable(),
    encrypt: (plain) => safe.encryptString(plain).toString("base64"),
    decrypt: (cipher) => safe.decryptString(Buffer.from(cipher, "base64")),
  };
}
