import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CredentialStore, credentialValue, type Credential, type Encryptor } from "../main/pairing/credentials.ts";

const dir = () => mkdtempSync(path.join(os.tmpdir(), "creds-"));

const cred = (n = 1): Credential => ({
  deviceId: n.toString(16).padStart(32, "0"),
  key: "A".repeat(43),
  fingerprint: "ab".repeat(32),
  url: `https://192.168.1.${n}:3100`,
});

/** A reversible fake keyring; `usable: false` is Linux's basic_text. */
const encryptor = (usable = true, backend = "gnome_libsecret"): Encryptor => ({
  backend,
  usable,
  encrypt: (plain) => Buffer.from(`enc:${Buffer.from(plain).toString("hex")}`).toString("base64"),
  decrypt(cipher) {
    const text = Buffer.from(cipher, "base64").toString();
    if (!text.startsWith("enc:")) throw new Error("not ours");
    return Buffer.from(text.slice(4), "hex").toString();
  },
});

test("remember on persists, reloads, and the file holds no plaintext key or pin", () => {
  const d = dir();
  try {
    const a = new CredentialStore(d, encryptor());
    assert.deepEqual(a.save("s1", cred(1), true), { persisted: true });
    assert.equal(a.isRemembered("s1"), true);
    const raw = readFileSync(a.file, "utf8");
    assert.ok(!raw.includes("A".repeat(43)) && !raw.includes("ab".repeat(32)) && !raw.includes("192.168"));
    if (os.platform() !== "win32") assert.equal(statSync(a.file).mode & 0o777, 0o600);
    const b = new CredentialStore(d, encryptor());
    assert.deepEqual(b.get("s1"), cred(1));
    assert.equal(credentialValue(cred(1)), `${cred(1).deviceId}.${"A".repeat(43)}`);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("remember off is memory only: nothing on disk, gone after a restart", () => {
  const d = dir();
  try {
    const a = new CredentialStore(d, encryptor());
    assert.deepEqual(a.save("s1", cred(1), false), { persisted: false });
    assert.equal(a.has("s1"), true);
    assert.equal(a.isRemembered("s1"), false);
    assert.equal(existsSync(a.file), false);
    assert.equal(new CredentialStore(d, encryptor()).has("s1"), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("basic_text (no keyring) never writes a key, even with remember on; the credential still works this run", () => {
  const d = dir();
  try {
    const a = new CredentialStore(d, encryptor(false, "basic_text"));
    assert.deepEqual(a.save("s1", cred(1), true), { persisted: false });
    assert.deepEqual(a.get("s1"), cred(1));
    assert.equal(existsSync(a.file), false);
    // An encryptor that throws on encrypt degrades to memory only as well.
    const broken: Encryptor = { backend: "x", usable: true, encrypt: () => { throw new Error("locked"); }, decrypt: () => "" };
    const b = new CredentialStore(d, broken);
    assert.deepEqual(b.save("s2", cred(2), true), { persisted: false });
    assert.equal(b.has("s2"), true);
    assert.equal(existsSync(b.file), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("forget removes the credential and the pin from memory and disk; saving without remember drops an older remembered copy", () => {
  const d = dir();
  try {
    const a = new CredentialStore(d, encryptor());
    a.save("s1", cred(1), true);
    a.save("s2", cred(2), true);
    a.forget("s1");
    assert.equal(a.has("s1"), false);
    const b = new CredentialStore(d, encryptor());
    assert.equal(b.has("s1"), false);
    assert.equal(b.has("s2"), true);
    b.save("s2", cred(2), false);
    assert.equal(new CredentialStore(d, encryptor()).has("s2"), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("an entry that will not decrypt is skipped but kept; a damaged entry never pairs; retainOnly drops strays", () => {
  const d = dir();
  try {
    const a = new CredentialStore(d, encryptor());
    a.save("s1", cred(1), true);
    a.save("s2", cred(2), true);
    // Locked keyring: nothing decrypts, nothing is paired, and a later save keeps the other entry.
    const locked: Encryptor = { ...encryptor(), decrypt: () => { throw new Error("locked"); } };
    const l = new CredentialStore(d, locked);
    assert.equal(l.has("s1"), false);
    l.save("s3", cred(3), true);
    const back = new CredentialStore(d, encryptor());
    assert.deepEqual([back.has("s1"), back.has("s2"), back.has("s3")], [true, true, true]);
    // A decrypted value of the wrong shape is not a credential.
    const file = JSON.parse(readFileSync(back.file, "utf8"));
    file.entries["s4"] = encryptor().encrypt(JSON.stringify({ deviceId: "x", key: "y" }));
    writeFileSync(back.file, JSON.stringify(file));
    const shaped = new CredentialStore(d, encryptor());
    assert.equal(shaped.has("s4"), false);
    shaped.retainOnly(["s1"]);
    const final = new CredentialStore(d, encryptor());
    assert.deepEqual([final.has("s1"), final.has("s2"), final.has("s4")], [true, false, false]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
