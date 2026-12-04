// Pure helpers for discovery: the /api/hello payload, rail monograms and de-duplication.
import { isIpAddress } from "./address.ts";

/** What `GET /api/hello` returns (public; no project or session data). */
export type Hello = {
  name: string;
  version: string;
  pairing: boolean;
  tls: boolean;
  /** The certificate fingerprint the server announces. A hint for wording errors; never trusted. */
  fingerprint?: string;
  /** It has POST /api/shutdown; older ADE leaves this out. */
  canShutdown?: true;
};

const isFingerprint = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/** Validate a hello body. `null` when it isn't ADE's: `ade` must be exactly true. */
export function parseHello(body: unknown): Hello | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b["ade"] !== true) return null;
  return {
    name: clean(b["name"], 80),
    version: clean(b["version"], 40),
    pairing: b["pairing"] === true,
    tls: b["tls"] === true,
    ...(isFingerprint(b["fingerprint"]) ? { fingerprint: b["fingerprint"] } : {}),
    ...(b["canShutdown"] === true ? { canShutdown: true as const } : {}),
  };
}

/**
 * The rail monogram. The server's own name wins; a name that is an address (or has no
 * letter) falls back to the host: its first letter, or "#" plus the last number of an IP,
 * so 192.168.1.40 is "#40" and never a lone digit.
 */
function hostOf(origin: string): string | null {
  try {
    return new URL(origin).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return null;
  }
}

export function monogramOf(name: string, origin: string): string {
  const letter = (text: string) => /\p{L}/u.exec(text)?.[0]?.toUpperCase();
  if (name && !isIpAddress(name.replace(/^\[|\]$/g, ""))) {
    const l = letter(name);
    if (l) return l;
  }
  const host = hostOf(origin) ?? name;
  if (isIpAddress(host)) {
    const last = host.includes(":") ? (host.split(":").filter(Boolean).at(-1) ?? "") : (host.split(".").at(-1) ?? "");
    const tail = last.slice(-3);
    return tail ? `#${tail}` : "#";
  }
  return letter(host) ?? "#";
}

export type Identified = { origin: string; name: string; version?: string | null };

const norm = (name: string) => name.trim().toLowerCase();

/**
 * Same server? The same origin, or the same hello name and version (a server reached
 * through its LAN address, its Tailscale address and a saved one has three origins).
 * A missing version counts as "unknown", so it doesn't split a match.
 */
export function sameServer(a: Identified, b: Identified): boolean {
  if (a.origin === b.origin) return true;
  if (!norm(a.name) || norm(a.name) !== norm(b.name)) return false;
  return !a.version || !b.version || a.version === b.version;
}

/**
 * Drop discovered entries that are already saved or this computer, and Tailscale entries
 * already found on the network. Saved wins, then the network, then Tailscale.
 */
export function dedupeDiscovered<T extends Identified>(
  { saved, network, tailscale }: { saved: Identified[]; network: T[]; tailscale: T[] },
  isSelf: (origin: string) => boolean = () => false,
): { network: T[]; tailscale: T[] } {
  const taken: Identified[] = [...saved];
  const take = (list: T[]) => {
    const out: T[] = [];
    for (const item of list) {
      if (isSelf(item.origin) || taken.some((t) => sameServer(t, item))) continue;
      taken.push(item);
      out.push(item);
    }
    return out;
  };
  const n = take(network);
  return { network: n, tailscale: take(tailscale) };
}
