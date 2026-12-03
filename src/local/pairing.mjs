// The ADE password (ADR 0006). `ade password` registers an OPAQUE record in `<dataDir>/pairing.json`;
// ADE Desktop proves the password against it over TLS (`POST /api/pair/start` and `/finish`) and
// receives a device key sealed under the OPAQUE session key. The password is never stored or sent.
//
// Certificate binding. @serenity-kit/opaque 1.1.0 has no `context` option, only `identifiers`, so
// ADE uses the identifiers: the server identity is the ASCII hex SHA-256 of the certificate's DER
// and the client identity is "ade". They are fixed when the password is registered, so a client
// that sees any other certificate gets `undefined` from `client.finishLogin` and cannot answer.
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { deviceKeyHash } from "./devices.mjs";
import { body, json } from "./http.mjs";

export const USER_IDENTIFIER = "ade";
export const CLIENT_IDENTITY = "ade";
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 1024;
const LOGIN_TTL_MS = 60_000;
const MAX_PENDING_LOGINS = 256;
const MAX_ATTEMPTS = 5;
const STRIKE_MEMORY_MS = 10 * 60_000;
const LEVEL_MEMORY_MS = 24 * 60 * 60_000;
const MAX_LOCK_MINUTES = 60;
const GLOBAL_LIMIT = 40;
const MAX_TRACKED_ADDRESSES = 4096;
const SWEEP_INTERVAL_MS = 60_000;
const GLOBAL_WINDOW_MS = 60_000;
const WRONG_PASSWORD = { error: "Wrong password." };

const pairingFile = (dataDir) => path.join(dataDir, "pairing.json");

/** The OPAQUE identities both sides use for a certificate fingerprint. @param {string} fingerprint */
export const identifiersFor = (fingerprint) => ({ client: CLIENT_IDENTITY, server: fingerprint });

/** @returns {Promise<typeof import("@serenity-kit/opaque")>} the library, with its WASM ready */
async function loadOpaque() {
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  return opaque;
}

/**
 * The saved pairing record, or null when there is none or it is not a usable record.
 * @param {string} dataDir
 * @returns {{ serverSetup: string, registrationRecord: string, userIdentifier: string, createdAt: string, certFingerprint: string } | null}
 */
export function readPairing(dataDir) {
  try {
    const data = JSON.parse(readFileSync(pairingFile(dataDir), "utf8"));
    const ok = ["serverSetup", "registrationRecord", "createdAt", "certFingerprint"].every(
      (key) => typeof data?.[key] === "string" && data[key],
    );
    if (!ok || data.userIdentifier !== USER_IDENTIFIER) return null;
    if (!/^[0-9a-f]{64}$/.test(data.certFingerprint)) return null;
    return data;
  } catch {
    return null;
  }
}

/** Whether a pairing file is present (valid or not). @param {string} dataDir */
export const pairingFileExists = (dataDir) => existsSync(pairingFile(dataDir));

/**
 * Sets or changes the ADE password. Runs both halves of OPAQUE registration in this process, so
 * the password never leaves it, and keeps the server setup (the server's long-term key) when one
 * already exists. Existing paired devices are not touched.
 * @param {{ dataDir: string, password: string, fingerprint: string, now?: () => number }} options
 */
export async function setPassword({ dataDir, password, fingerprint, now = Date.now }) {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new Error(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (password.length > MAX_PASSWORD_LENGTH) throw new Error("That password is too long.");
  const opaque = await loadOpaque();
  const serverSetup = readPairing(dataDir)?.serverSetup ?? opaque.server.createSetup();
  const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({
    password,
  });
  const { registrationResponse } = opaque.server.createRegistrationResponse({
    serverSetup,
    userIdentifier: USER_IDENTIFIER,
    registrationRequest,
  });
  const { registrationRecord } = opaque.client.finishRegistration({
    clientRegistrationState,
    registrationResponse,
    password,
    identifiers: identifiersFor(fingerprint),
  });
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = pairingFile(dataDir);
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const record = {
    serverSetup,
    registrationRecord,
    userIdentifier: USER_IDENTIFIER,
    createdAt: new Date(now()).toISOString(),
    certFingerprint: fingerprint,
  };
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/**
 * Turns pairing off by deleting the pairing record. Devices already paired stay in devices.json.
 * @param {string} dataDir
 * @returns {boolean} whether a file was removed
 */
export function removePairing(dataDir) {
  const had = pairingFileExists(dataDir);
  rmSync(pairingFile(dataDir), { force: true });
  return had;
}

/** Decrypts-side contract: the key that seals the device key. */
export function sealingKey(sessionKey, fingerprint) {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(String(sessionKey), "base64url"),
      Buffer.from(fingerprint, "utf8"),
      Buffer.from("ade-device-key", "utf8"),
      32,
    ),
  );
}

/** AES-256-GCM with a random 12-byte IV; the ciphertext carries the 16-byte tag at its end. */
function seal(key, plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return { iv: iv.toString("base64"), ciphertext: ciphertext.toString("base64") };
}

/**
 * What the rate limit counts as one source: an IPv4 address (also when it arrives IPv4-mapped,
 * `::ffff:a.b.c.d`), or the /64 an IPv6 address belongs to, since one host owns a whole /64.
 * @param {unknown} address
 */
export function addressKey(address) {
  let text = String(address ?? "unknown")
    .toLowerCase()
    .replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (mapped) return mapped[1];
  if (!isIP(text)) return text;
  if (!text.includes(":")) return text;
  // Expand to eight groups (an embedded IPv4 tail counts as two) and keep the first four.
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail[1].split(".").map(Number);
    text =
      text.slice(0, -tail[1].length) +
      ((a << 8) | b).toString(16) +
      ":" +
      ((c << 8) | d).toString(16);
  }
  const [head, rest] = text.split("::");
  const front = head ? head.split(":") : [];
  const back = rest === undefined ? [] : rest ? rest.split(":") : [];
  const groups =
    rest === undefined
      ? front
      : [...front, ...Array(8 - front.length - back.length).fill("0"), ...back];
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(":")}::/64`;
}

/**
 * The pairing service behind `/api/pair/*`.
 * @param {{
 *   dataDir: string,
 *   devices: ReturnType<typeof import("./devices.mjs").createDeviceStore>,
 *   getFingerprint: () => string | null,
 *   now?: () => number,
 *   globalLimit?: number,
 *   maxTracked?: number,
 * }} options `getFingerprint` is the live certificate's fingerprint, null without TLS
 */
export function createPairing({
  dataDir,
  devices,
  getFingerprint,
  now = Date.now,
  globalLimit = GLOBAL_LIMIT,
  maxTracked = MAX_TRACKED_ADDRESSES,
}) {
  /** @type {Map<string, { state: string, deviceName: string, address: string, expires: number }>} */
  const pending = new Map();
  /** @type {Map<string, { strikes: number, level: number, lockedUntil: number, last: number }>} */
  const limits = new Map();
  /** @type {number[]} */
  let recent = [];

  /** The pairing record, when it was made for the certificate this server presents. */
  function usableRecord() {
    const fingerprint = getFingerprint();
    const record = readPairing(dataDir);
    return fingerprint && record?.certFingerprint === fingerprint ? record : null;
  }

  /** Whether `/api/hello` says pairing is on. */
  function enabled() {
    const record = readPairing(dataDir);
    const fingerprint = getFingerprint();
    return !!record && (!fingerprint || record.certFingerprint === fingerprint);
  }

  let lastSweep = 0;
  /** Forgets addresses that have been quiet for a day; at most once a minute. */
  function sweepLimits(current) {
    if (current - lastSweep < SWEEP_INTERVAL_MS) return;
    lastSweep = current;
    for (const [key, entry] of limits)
      if (entry.lockedUntil <= current && current - entry.last > LEVEL_MEMORY_MS)
        limits.delete(key);
  }

  /**
   * A tracked address, added if new. The table is capped: at the cap the oldest address that is
   * not locked out is dropped, and null means every slot is a lockout (the caller refuses).
   */
  function trackAddress(address, current) {
    const known = limits.get(address);
    if (known) return known;
    if (limits.size >= maxTracked) {
      const victim = [...limits].find(([, entry]) => entry.lockedUntil <= current)?.[0];
      if (victim === undefined) return null;
      limits.delete(victim);
    }
    const entry = { strikes: 0, level: 0, lockedUntil: 0, last: current };
    limits.set(address, entry);
    return entry;
  }

  /**
   * Counts one attempt for `address`. Returns the seconds to wait when it is refused.
   * Five attempts without a success lock the address for 1 minute, then 2, 4 ... up to an hour;
   * a success clears it. The global cap (40 a minute over every address) stops many addresses
   * from guessing together; it is a deliberate trade-off: a flood can block new pairing for a
   * minute at a time, but never a device that is already paired. A refused request leaves no
   * trace in the tables.
   * @returns {number | null}
   */
  function takeAttempt(address) {
    const current = now();
    sweepLimits(current);
    const known = limits.get(address);
    if (known && known.lockedUntil > current)
      return Math.ceil((known.lockedUntil - current) / 1000);
    recent = recent.filter((time) => current - time < GLOBAL_WINDOW_MS);
    if (recent.length >= globalLimit) return Math.ceil(GLOBAL_WINDOW_MS / 1000);
    const entry = trackAddress(address, current);
    if (!entry) return Math.ceil(GLOBAL_WINDOW_MS / 1000);
    if (current - entry.last > STRIKE_MEMORY_MS) entry.strikes = 0;
    if (entry.strikes >= MAX_ATTEMPTS) {
      entry.level += 1;
      entry.strikes = 0;
      const minutes = Math.min(2 ** (entry.level - 1), MAX_LOCK_MINUTES);
      entry.lockedUntil = current + minutes * 60_000;
      entry.last = current;
      return minutes * 60;
    }
    recent.push(current);
    entry.strikes += 1;
    entry.last = current;
    return null;
  }

  const forgive = (address) => limits.delete(address);

  function sweepPending() {
    const current = now();
    for (const [id, login] of pending) if (login.expires <= current) pending.delete(id);
    while (pending.size >= MAX_PENDING_LOGINS) pending.delete(pending.keys().next().value);
  }

  return {
    enabled,

    /** How many addresses the rate limit is tracking (for tests). */
    trackedAddresses: () => limits.size,

    /**
     * @param {{ address: string, tls: boolean, deviceName: unknown, startLoginRequest: unknown }} input
     * @returns {Promise<{ status: number, body: object, headers?: Record<string, string> }>}
     */
    async start({ address: from, tls, deviceName, startLoginRequest }) {
      const address = addressKey(from);
      if (!tls || !getFingerprint())
        return { status: 400, body: { error: "Pairing needs the encrypted connection." } };
      const wait = takeAttempt(address);
      if (wait !== null) return tooMany(wait);
      const name = typeof deviceName === "string" ? deviceName.trim() : "";
      if (
        !name ||
        name.length > 64 ||
        /[\u0000-\u001f\u007f]/.test(name) ||
        typeof startLoginRequest !== "string" ||
        !startLoginRequest ||
        startLoginRequest.length > 4096
      )
        return { status: 400, body: { error: "Invalid pairing request." } };
      const record = usableRecord();
      if (!record)
        return {
          status: 404,
          body: { error: "Pairing is off here. Run `ade password` on the server." },
        };
      try {
        const opaque = await loadOpaque();
        const { loginResponse, serverLoginState } = opaque.server.startLogin({
          userIdentifier: USER_IDENTIFIER,
          registrationRecord: record.registrationRecord,
          serverSetup: record.serverSetup,
          startLoginRequest,
          identifiers: identifiersFor(/** @type {string} */ (getFingerprint())),
        });
        sweepPending();
        const loginId = randomBytes(16).toString("hex");
        pending.set(loginId, {
          state: serverLoginState,
          deviceName: name,
          address,
          expires: now() + LOGIN_TTL_MS,
        });
        return { status: 200, body: { loginId, loginResponse } };
      } catch {
        return { status: 400, body: { error: "Invalid pairing request." } };
      }
    },

    /**
     * @param {{ address: string, tls: boolean, loginId: unknown, finishLoginRequest: unknown }} input
     * @returns {Promise<{ status: number, body: object, headers?: Record<string, string> }>}
     */
    async finish({ address: from, tls, loginId, finishLoginRequest }) {
      const address = addressKey(from);
      const fingerprint = getFingerprint();
      if (!tls || !fingerprint)
        return { status: 400, body: { error: "Pairing needs the encrypted connection." } };
      const entry = limits.get(address);
      if (entry && entry.lockedUntil > now())
        return tooMany(Math.ceil((entry.lockedUntil - now()) / 1000));
      if (typeof loginId !== "string" || typeof finishLoginRequest !== "string")
        return { status: 400, body: { error: "Invalid pairing request." } };
      // Single use: a login is taken out of the table whatever happens next.
      const login = pending.get(loginId);
      pending.delete(loginId);
      if (!login || login.expires <= now() || login.address !== address) {
        // An id that was never issued is a guess at the endpoint: it costs an attempt.
        const wait = login ? null : takeAttempt(address);
        return wait !== null ? tooMany(wait) : { status: 401, body: WRONG_PASSWORD };
      }
      if (!usableRecord() || finishLoginRequest.length > 4096)
        return { status: 401, body: WRONG_PASSWORD };
      let sessionKey;
      try {
        const opaque = await loadOpaque();
        ({ sessionKey } = opaque.server.finishLogin({
          finishLoginRequest,
          serverLoginState: login.state,
          identifiers: identifiersFor(fingerprint),
        }));
      } catch {
        return { status: 401, body: WRONG_PASSWORD };
      }
      const key = randomBytes(32);
      const device = devices.add({ name: login.deviceName, keyHash: deviceKeyHash(key) });
      forgive(address);
      return {
        status: 200,
        body: { deviceId: device.id, sealed: seal(sealingKey(sessionKey, fingerprint), key) },
      };
    },
  };
}

function tooMany(seconds) {
  return {
    status: 429,
    headers: { "retry-after": String(seconds) },
    body: { error: "Too many attempts. Wait and try again.", retryAfter: seconds },
  };
}

/**
 * HTTP glue for `/api/pair/start` and `/api/pair/finish`; the caller routes only those paths.
 * @param {ReturnType<typeof createPairing>} pairing
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {"start" | "finish"} step
 */
export async function servePair(pairing, req, res, step) {
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return json(res, 405, { error: "Use POST." });
  }
  const tls = /** @type {any} */ (req.socket)?.encrypted === true;
  let data;
  try {
    data = tls ? await body(req) : {};
  } catch (error) {
    if (/** @type {any} */ (error)?.status === 413) return json(res, 413, { error: error.message });
    return json(res, 400, { error: "Invalid pairing request." });
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) data = {};
  const address = req.socket?.remoteAddress;
  const result =
    step === "start"
      ? await pairing.start({ address, tls, ...pick(data, ["deviceName", "startLoginRequest"]) })
      : await pairing.finish({ address, tls, ...pick(data, ["loginId", "finishLoginRequest"]) });
  for (const [name, value] of Object.entries(result.headers ?? {})) res.setHeader(name, value);
  return json(res, result.status, result.body);
}

const pick = (data, keys) => Object.fromEntries(keys.map((key) => [key, data[key]]));
