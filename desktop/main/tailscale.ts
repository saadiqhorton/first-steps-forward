// Tailscale discovery: find the CLI, read `tailscale status --json` (argv array, timeout,
// never a shell), keep the online peers, and probe each for ADE. A missing, stopped or
// unreadable Tailscale is "no peers", not an error: the On Tailscale group just stays hidden.
import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { findOnPath, type FindOptions } from "./find-bin.ts";
import { mapLimit } from "./pool.ts";
import { probeAde, type ProbeFn } from "./probe.ts";
import type { DiscoveredServer } from "../shared/types.ts";
import { displayOf } from "../shared/address.ts";

export const TAILSCALE_PORT = 3100;
export const TAILSCALE_PROBE_MS = 1500;
export const TAILSCALE_CONCURRENCY = 16;
const STATUS_TIMEOUT_MS = 5000;

const FIXED_PATHS: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale"],
  linux: ["/usr/local/bin/tailscale"],
  win32: ["C:\\Program Files\\Tailscale\\tailscale.exe"],
};

function isRunnable(file: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The tailscale CLI: PATH first (PATHEXT on Windows), then the usual install locations. */
export function resolveTailscaleCli(
  { env = process.env, platform = process.platform, exists = (f: string) => isRunnable(f, platform) }: FindOptions & { exists?: (file: string) => boolean } = {},
): string | null {
  const onPath = findOnPath("tailscale", { env, platform });
  if (onPath) return onPath;
  return (FIXED_PATHS[platform] ?? []).find((f) => exists(f)) ?? null;
}

export type TailscalePeer = { host: string; dnsName: string; ip: string };

/**
 * Online peers of a running tailnet from `tailscale status --json` output.
 * `null` when Tailscale isn't running (or the JSON isn't a status). Self is left out.
 */
export function parseTailscaleStatus(json: unknown): TailscalePeer[] | null {
  if (!json || typeof json !== "object") return null;
  const status = json as Record<string, unknown>;
  if (status["BackendState"] !== "Running") return null;
  const peers = status["Peer"];
  if (!peers || typeof peers !== "object") return [];
  const out: TailscalePeer[] = [];
  for (const raw of Object.values(peers as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Record<string, unknown>;
    if (p["Online"] !== true) continue;
    const ips = Array.isArray(p["TailscaleIPs"]) ? p["TailscaleIPs"] : [];
    const ip = typeof ips[0] === "string" ? ips[0] : "";
    if (!ip) continue;
    const dnsName = typeof p["DNSName"] === "string" ? p["DNSName"].replace(/\.$/, "") : "";
    const host = typeof p["HostName"] === "string" ? p["HostName"] : dnsName.split(".")[0] || ip;
    out.push({ host, dnsName, ip });
  }
  return out;
}

export type RunStatus = (cli: string) => Promise<unknown>;

/** Run `tailscale status --json`. Rejects on a missing binary, a timeout or bad output. */
export const runTailscaleStatus: RunStatus = (cli) =>
  new Promise((resolve, reject) => {
    execFile(
      cli,
      ["status", "--json"],
      { timeout: STATUS_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: "1" } },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(e);
        }
      },
    );
  });

export type TailscaleOptions = {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  cli?: string | null;
  run?: RunStatus;
  probe?: ProbeFn;
  port?: number;
};

/** Origins to probe for one peer: its tailnet IP on ADE's port, and its https name (`tailscale serve`). */
export function peerOrigins(peer: TailscalePeer, port: number): string[] {
  const host = peer.ip.includes(":") ? `[${peer.ip}]` : peer.ip;
  return [...(peer.dnsName ? [`https://${peer.dnsName}`] : []), `http://${host}:${port}`];
}

const peerKey = (p: TailscalePeer) => `${p.dnsName}|${p.ip}`;

/** Find ADE on the tailnet. Quiet by design: any failure is an empty list. */
export async function scanTailscale({
  env = process.env,
  platform = process.platform,
  cli = resolveTailscaleCli({ env, platform }),
  run = runTailscaleStatus,
  probe = probeAde,
  port = TAILSCALE_PORT,
}: TailscaleOptions = {}): Promise<DiscoveredServer[]> {
  if (!cli) return [];
  let peers: TailscalePeer[] | null;
  try {
    peers = parseTailscaleStatus(await run(cli));
  } catch {
    return [];
  }
  if (!peers?.length) return [];
  const jobs = peers.flatMap((peer) => peerOrigins(peer, port).map((origin) => ({ peer, origin })));
  const results = await mapLimit(jobs, TAILSCALE_CONCURRENCY, async ({ peer, origin }) => {
    const r = await probe(origin, { timeoutMs: TAILSCALE_PROBE_MS }).catch(() => null);
    return r?.kind === "ade" ? { peer, origin, hello: r.hello } : null;
  });
  // One entry per peer; its https name wins over the plain tailnet address (jobs list it first).
  const found = new Map<string, DiscoveredServer>();
  for (const hit of results) {
    if (!hit || found.has(peerKey(hit.peer))) continue;
    found.set(peerKey(hit.peer), {
      origin: hit.origin,
      name: hit.hello?.name || hit.peer.host,
      version: hit.hello?.version ?? "",
      display: displayOf(hit.origin),
    });
  }
  return [...found.values()];
}
