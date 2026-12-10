// Paired devices (ADR 0006): `<dataDir>/devices.json` holds, per device, only the SHA-256 of its
// key, never the key. A device presents `<deviceId>.<base64url key>`; it is checked in constant
// time and only the caller decides whether the request was encrypted.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const TOUCH_INTERVAL_MS = 60_000;
const DEVICE_ID = /^[0-9a-f]{32}$/;
const KEY_HASH = /^[0-9a-f]{64}$/;

const sha256 = (value) => createHash("sha256").update(value).digest();

/**
 * @typedef {{ id: string, name: string, keyHash: string, createdAt: string, lastSeenAt: string }} Device
 */

/**
 * @param {string} dataDir
 * @param {{ now?: () => number }} [options]
 */
export function createDeviceStore(dataDir, { now = Date.now } = {}) {
  const file = path.join(dataDir, "devices.json");
  /** @type {Device[]} */
  let devices = [];
  /** What the cached list was read from, so another process's edit or delete is noticed. */
  let version = "absent";
  const lastTouched = new Map();

  const stamp = () => {
    try {
      const stat = statSync(file);
      return `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    } catch {
      return "absent";
    }
  };

  function refresh() {
    const current = stamp();
    if (current === version) return;
    version = current;
    devices = [];
    if (current === "absent") return;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(parsed?.devices))
        devices = parsed.devices.filter(
          (item) =>
            DEVICE_ID.test(String(item?.id)) &&
            KEY_HASH.test(String(item?.keyHash)) &&
            typeof item?.name === "string",
        );
    } catch {
      // An unreadable file lists no devices: nobody is admitted by a damaged record.
      devices = [];
    }
  }

  function persist() {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ devices }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    version = stamp();
  }

  return {
    /** @returns {Device[]} a copy, oldest first */
    list() {
      refresh();
      return devices.map((device) => ({ ...device }));
    },

    /**
     * @param {{ name: string, keyHash: string }} fields
     * @returns {Device}
     */
    add({ name, keyHash }) {
      refresh();
      const stampNow = new Date(now()).toISOString();
      const device = {
        id: randomBytes(16).toString("hex"),
        name,
        keyHash,
        createdAt: stampNow,
        lastSeenAt: stampNow,
      };
      devices = [...devices, device];
      persist();
      lastTouched.set(device.id, now());
      return { ...device };
    },

    /** @param {string} id @returns {boolean} whether a device was removed */
    remove(id) {
      refresh();
      if (!devices.some((device) => device.id === id)) return false;
      devices = devices.filter((device) => device.id !== id);
      lastTouched.delete(id);
      persist();
      return true;
    },

    /**
     * The device a credential belongs to, or null. Records the visit at most once a minute.
     * @param {unknown} credential `<deviceId>.<base64url key>`
     * @returns {Device | null}
     */
    authenticate(credential) {
      const match = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(String(credential ?? ""));
      if (!match) return null;
      refresh();
      const device = devices.find((item) => item.id === match[1]);
      // Hash and compare even for an unknown id so a miss costs the same as a wrong key.
      const expected = Buffer.from(device?.keyHash ?? "0".repeat(64), "hex");
      const presented = sha256(Buffer.from(match[2], "base64url"));
      const equal = timingSafeEqual(expected, presented);
      if (!device || !equal) return null;
      const current = now();
      if (current - (lastTouched.get(device.id) ?? 0) >= TOUCH_INTERVAL_MS) {
        lastTouched.set(device.id, current);
        device.lastSeenAt = new Date(current).toISOString();
        try {
          persist();
        } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- A read-only data directory must not lock a paired device out
      }
      return { ...device };
    },
  };
}

/** SHA-256 of a device key, as stored in devices.json. @param {Buffer} key */
export const deviceKeyHash = (key) => sha256(key).toString("hex");
