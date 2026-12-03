// The server's own pairing code (src/local/pairing.mjs, read-only), run in process against a
// scratch data folder, so the desktop's client is tested against the real thing, not a copy.
import { mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDeviceStore } from "../../../src/local/devices.mjs";
import { createPairing, setPassword } from "../../../src/local/pairing.mjs";
import type { PairRequest } from "../../main/pairing/flow.ts";

export const FINGERPRINT = "ab".repeat(32);

export async function makeServer({
  password = "correct horse battery",
  fingerprint = FINGERPRINT,
  registered = true,
  globalLimit,
}: { password?: string; fingerprint?: string; registered?: boolean; globalLimit?: number } = {}) {
  // TMPDIR points at the repo's test-tmp when run through `npm test`.
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "pair-"));
  mkdirSync(dataDir, { recursive: true });
  if (registered) await setPassword({ dataDir, password, fingerprint });
  const devices = createDeviceStore(dataDir);
  const pairing = createPairing({ dataDir, devices, getFingerprint: () => fingerprint, ...(globalLimit ? { globalLimit } : {}) });
  const calls: string[] = [];
  /** What `POST /api/pair/*` over TLS from `address` would do. */
  const request = (address = "203.0.113.9", tls = true): PairRequest => async (route, json) => {
    calls.push(route);
    const input = { address, tls, ...(json as object) };
    const service = pairing as unknown as Record<"start" | "finish", (i: object) => Promise<{ status: number; body: object }>>;
    const result = await service[route === "/api/pair/start" ? "start" : "finish"](input);
    return { status: result.status, body: JSON.stringify(result.body) };
  };
  return { dataDir, devices, pairing, request, calls };
}
