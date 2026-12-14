// The desktop's pairing client against the server's real pairing code (no mocks of OPAQUE,
// HKDF or AES): success, wrong password, a certificate the password wasn't registered for,
// the rate limit, pairing off, and the sealed-key checks.
import assert from "node:assert/strict";
import { createCipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import test from "node:test";
import { unsealDeviceKey } from "../main/pairing/crypto.ts";
import { PairError } from "../main/pairing/errors.ts";
import { CLIENT_IDENTITY, pairWithServer } from "../main/pairing/flow.ts";
import { FINGERPRINT, makeServer } from "./fixtures/server-pairing.ts";

const OTHER = "cd".repeat(32);

async function failure(run: () => Promise<unknown>): Promise<PairError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof PairError, `expected a PairError, got ${String(error)}`);
    return error;
  }
  throw new Error("expected pairing to fail");
}

test("the right password pairs: the unsealed key is the one the server stored the hash of", async () => {
  const s = await makeServer();
  const out = await pairWithServer({ password: "correct horse battery", deviceName: "studio", fingerprint: FINGERPRINT, request: s.request() });
  assert.match(out.deviceId, /^[0-9a-f]{32}$/);
  assert.match(out.key, /^[A-Za-z0-9_-]{43}$/);
  const device = s.devices.authenticate(`${out.deviceId}.${out.key}`);
  assert.equal(device?.name, "studio");
  assert.deepEqual(s.calls, ["/api/pair/start", "/api/pair/finish"]);
  assert.equal(s.devices.authenticate(`${out.deviceId}.${randomBytes(32).toString("base64url")}`), null);
});

test("a wrong password says so and creates no device; the finish step is never sent", async () => {
  const s = await makeServer();
  const e = await failure(() => pairWithServer({ password: "not the password", deviceName: "studio", fingerprint: FINGERPRINT, request: s.request() }));
  assert.equal(e.kind, "wrong-password");
  assert.equal(e.message, "Wrong password.");
  assert.deepEqual(s.calls, ["/api/pair/start"]);
  assert.equal(s.devices.list().length, 0);
});

test("a certificate the password was not registered for fails the proof, so nothing is sent or created", async () => {
  const s = await makeServer();
  // The client saw OTHER's certificate (a man in the middle); the server registered FINGERPRINT.
  const e = await failure(() => pairWithServer({ password: "correct horse battery", deviceName: "studio", fingerprint: OTHER, request: s.request() }));
  assert.equal(e.kind, "wrong-password"); // OPAQUE cannot tell the two apart
  assert.deepEqual(s.calls, ["/api/pair/start"]);
  assert.equal(s.devices.list().length, 0);
  // With the server's plain-HTTP hello announcing a different certificate, the failure says so.
  const s2 = await makeServer();
  const m = await failure(() => pairWithServer({ password: "correct horse battery", deviceName: "studio", fingerprint: OTHER, announced: FINGERPRINT, request: s2.request() }));
  assert.equal(m.kind, "mismatch");
  assert.match(m.message, /isn't the server it says it is/);
  assert.equal(s2.devices.list().length, 0);
});

test("429 carries the wait in minutes, rounded up", async () => {
  const s = await makeServer();
  let last: PairError | null = null;
  for (let i = 0; i < 6; i++)
    last = await failure(() => pairWithServer({ password: "nope nope nope", deviceName: "studio", fingerprint: FINGERPRINT, request: s.request("198.51.100.7") }));
  assert.equal(last?.kind, "rate-limit");
  assert.equal(last?.message, "Too many tries. Try again in 1 minute.");
  assert.equal(last?.retryAfter, 60);
});

test("pairing off (404) and plain HTTP (400) are named, not turned into a wrong password", async () => {
  const off = await makeServer({ registered: false });
  const e = await failure(() => pairWithServer({ password: "whatever it is", deviceName: "studio", fingerprint: FINGERPRINT, request: off.request() }));
  assert.equal(e.kind, "pairing-off");
  assert.equal(e.message, "Pairing is off on that computer. Run `fsf password` on it first.");
  const s = await makeServer();
  const plain = await failure(() => pairWithServer({ password: "correct horse battery", deviceName: "studio", fingerprint: FINGERPRINT, request: s.request("203.0.113.9", false) }));
  assert.equal(plain.kind, "server-error");
});

/** Seal `plain` exactly as src/local/pairing.mjs does (HKDF over the session key, AES-256-GCM). */
function sealLikeServer(sessionKey: string, fingerprint: string, plain: Buffer) {
  const key = Buffer.from(hkdfSync("sha256", Buffer.from(sessionKey, "base64url"), Buffer.from(fingerprint, "utf8"), Buffer.from("fsf-device-key", "utf8"), 32));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return { iv: iv.toString("base64"), ciphertext: ciphertext.toString("base64") };
}

test("unsealing: only the right session key and fingerprint open it, and the size is checked", () => {
  const sessionKey = randomBytes(64).toString("base64url");
  const key = randomBytes(32);
  const sealed = sealLikeServer(sessionKey, FINGERPRINT, key);
  assert.deepEqual(unsealDeviceKey({ sessionKey, fingerprint: FINGERPRINT, sealed }), key);
  assert.throws(() => unsealDeviceKey({ sessionKey, fingerprint: OTHER, sealed }));
  assert.throws(() => unsealDeviceKey({ sessionKey: randomBytes(64).toString("base64url"), fingerprint: FINGERPRINT, sealed }));
  const bytes = Buffer.from(sealed.ciphertext, "base64");
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  assert.throws(() => unsealDeviceKey({ sessionKey, fingerprint: FINGERPRINT, sealed: { ...sealed, ciphertext: bytes.toString("base64") } }));
  assert.throws(() => unsealDeviceKey({ sessionKey, fingerprint: FINGERPRINT, sealed: sealLikeServer(sessionKey, FINGERPRINT, randomBytes(31)) }), /wrong size/);
  assert.throws(() => unsealDeviceKey({ sessionKey, fingerprint: FINGERPRINT, sealed: { iv: Buffer.alloc(8).toString("base64"), ciphertext: sealed.ciphertext } }), /wrong size/);
});

test("a fixed vector from the ADR's construction opens (guards the HKDF parameters)", () => {
  const sessionKey = Buffer.alloc(64, 7).toString("base64url");
  const key = Buffer.alloc(32, 9);
  // Derive independently: sha256-based HKDF extract+expand written out by hand.
  const salt = Buffer.from(FINGERPRINT, "utf8");
  const prk = createHmacHex(salt, Buffer.from(sessionKey, "base64url"));
  const okm = createHmacHex(prk, Buffer.concat([Buffer.from("fsf-device-key", "utf8"), Buffer.from([1])]));
  const iv = Buffer.alloc(12, 3);
  const cipher = createCipheriv("aes-256-gcm", okm, iv);
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final(), cipher.getAuthTag()]);
  const sealed = { iv: iv.toString("base64"), ciphertext: ciphertext.toString("base64") };
  assert.deepEqual(unsealDeviceKey({ sessionKey, fingerprint: FINGERPRINT, sealed }), key);
});

test("the desktop pairs as fsf, the identity the server registers", () => {
  assert.equal(CLIENT_IDENTITY, "fsf");
});

test("a key sealed under the old ade-device-key info does not open", () => {
  const sessionKey = Buffer.alloc(64, 7).toString("base64url");
  const key = Buffer.alloc(32, 9);
  const prk = createHmacHex(Buffer.from(FINGERPRINT, "utf8"), Buffer.from(sessionKey, "base64url"));
  const old = createHmacHex(prk, Buffer.concat([Buffer.from("ade-device-key", "utf8"), Buffer.from([1])]));
  const iv = Buffer.alloc(12, 3);
  const cipher = createCipheriv("aes-256-gcm", old, iv);
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final(), cipher.getAuthTag()]);
  const sealed = { iv: iv.toString("base64"), ciphertext: ciphertext.toString("base64") };
  assert.throws(() => unsealDeviceKey({ sessionKey, fingerprint: FINGERPRINT, sealed }));
});

function createHmacHex(key: Buffer, data: Buffer): Buffer {
  const block = 64;
  const k = key.length > block ? createHash("sha256").update(key).digest() : key;
  const pad = Buffer.alloc(block);
  k.copy(pad);
  const ipad = Buffer.from(pad.map((b) => b ^ 0x36));
  const opad = Buffer.from(pad.map((b) => b ^ 0x5c));
  const inner = createHash("sha256").update(ipad).update(data).digest();
  return createHash("sha256").update(opad).update(inner).digest();
}
