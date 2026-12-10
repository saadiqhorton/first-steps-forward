// Discovery: servers on the local network (mDNS hints, each confirmed with ADE's hello)
// and on Tailscale. Everything here runs only while the connect screen is visible:
// `start()` when it appears, `stop()` when you go into a server. While started it rescans
// every 60 s and on `scan()` (window focus). Errors are silent in the UI and logged once.
import { displayOf } from "../shared/address.ts";
import type { DiscoveredServer } from "../shared/types.ts";
import type { LanBrowser, LanService } from "./lan.ts";
import { mapLimit } from "./pool.ts";
import { probeAde, type ProbeFn, type ProbeResult } from "./probe.ts";

export const RESCAN_MS = 60_000;
export const STALE_MS = 60_000;
export const LAN_PROBE_MS = 1500;

type Entry = DiscoveredServer & { seen: number };

/** Network entries with the time each was last confirmed; stale ones drop. */
export class LanRegistry {
  #entries = new Map<string, Entry>();
  #now: () => number;
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }
  upsert(server: DiscoveredServer): boolean {
    const old = this.#entries.get(server.origin);
    this.#entries.set(server.origin, { ...server, seen: this.#now() });
    return !old || old.name !== server.name || old.version !== server.version;
  }
  touchAll(): void {
    for (const e of this.#entries.values()) e.seen = this.#now();
  }
  remove(origin: string): boolean {
    return this.#entries.delete(origin);
  }
  /** Drop entries not confirmed within `staleMs`. True when something dropped. */
  prune(staleMs = STALE_MS): boolean {
    let dropped = false;
    for (const [origin, e] of this.#entries) {
      if (this.#now() - e.seen > staleMs) {
        this.#entries.delete(origin);
        dropped = true;
      }
    }
    return dropped;
  }
  origins(): string[] {
    return [...this.#entries.keys()];
  }
  list(): DiscoveredServer[] {
    return [...this.#entries.values()]
      .map(({ seen: _seen, ...s }) => s)
      .sort((a, b) => a.name.localeCompare(b.name) || a.origin.localeCompare(b.origin));
  }
}

/** Candidate origins for an mDNS hit: IPv4 first, then global IPv6; link-local is skipped. */
export function lanOrigins(service: LanService): string[] {
  const v4 = service.addresses.filter((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a));
  const v6 = service.addresses.filter((a) => a.includes(":") && !/^fe80/i.test(a)).map((a) => `[${a}]`);
  const hosts = [...v4, ...v6];
  if (!hosts.length && service.host) hosts.push(service.host.replace(/\.$/, ""));
  return hosts.map((h) => `http://${h}:${service.port}`);
}

export type DiscoveryOptions = {
  lan: LanBrowser | null;
  /** Tailscale peers running ADE. Never rejects. */
  tailscale: () => Promise<DiscoveredServer[]>;
  probe?: ProbeFn;
  onChange: () => void;
  /** Extra work for each scan (probing saved servers on this computer's other ports). */
  onScan?: () => Promise<void>;
  log?: (message: string) => void;
  now?: () => number;
  rescanMs?: number;
  staleMs?: number;
};

export class Discovery {
  #o: DiscoveryOptions;
  #lan = new LanRegistry();
  #hints = new Map<string, LanService>();
  #tailscale: DiscoveredServer[] = [];
  #timer: NodeJS.Timeout | null = null;
  #pruneTimer: NodeJS.Timeout | null = null;
  #running = false;
  #logged = new Set<string>();
  #scanning: Promise<void> | null = null;

  constructor(o: DiscoveryOptions) {
    this.#o = o;
    this.#lan = new LanRegistry(o.now);
  }

  get running(): boolean {
    return this.#running;
  }

  get network(): DiscoveredServer[] {
    return this.#lan.list();
  }
  get tailscale(): DiscoveredServer[] {
    return this.#tailscale;
  }

  #log(key: string, message: string) {
    if (this.#logged.has(key)) return;
    this.#logged.add(key);
    (this.#o.log ?? ((m) => console.warn(m)))(message);
  }

  #probe(origin: string) {
    return (this.#o.probe ?? probeAde)(origin, { timeoutMs: LAN_PROBE_MS }).catch((): ProbeResult => ({ kind: "unreachable", reason: "error" }));
  }

  /** Confirm an mDNS hit with the hello; only a confirmed ADE is shown. */
  async #confirm(service: LanService): Promise<void> {
    for (const origin of lanOrigins(service)) {
      const r = await this.#probe(origin);
      if (r.kind !== "ade") continue;
      if (!this.#hints.has(service.key)) return; // went away meanwhile
      const changed = this.#lan.upsert({
        origin,
        name: r.hello?.name || service.name,
        version: r.hello?.version ?? "",
        display: displayOf(origin),
      });
      if (changed) this.#o.onChange();
      return;
    }
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#lan.touchAll(); // away from the screen, nothing re-confirmed them: start fresh
    const { lan } = this.#o;
    lan?.start({
      up: (service) => {
        this.#hints.set(service.key, service);
        void this.#confirm(service);
      },
      down: (key) => {
        const hint = this.#hints.get(key);
        this.#hints.delete(key);
        if (hint && lanOrigins(hint).some((o) => this.#lan.remove(o))) this.#o.onChange();
      },
      error: (error) => this.#log("lan", `ADE Desktop: network discovery is unavailable (${(error as Error)?.message ?? String(error)}).`),
    });
    this.#timer = setInterval(() => void this.scan(), this.#o.rescanMs ?? RESCAN_MS);
    this.#pruneTimer = setInterval(() => this.#prune(), 5000);
    void this.scan();
  }

  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#o.lan?.stop();
    if (this.#timer) clearInterval(this.#timer);
    if (this.#pruneTimer) clearInterval(this.#pruneTimer);
    this.#timer = this.#pruneTimer = null;
  }

  #prune() {
    if (this.#lan.prune(this.#o.staleMs ?? STALE_MS)) this.#o.onChange();
  }

  /** Rescan now: Tailscale peers, the network entries again, and hints that never confirmed. */
  scan(): Promise<void> {
    this.#scanning ??= this.#scan().finally(() => {
      this.#scanning = null;
    });
    return this.#scanning;
  }

  async #scan(): Promise<void> {
    const confirmed = new Set(this.#lan.origins());
    const retry = [...this.#hints.values()].filter((s) => !lanOrigins(s).some((o) => confirmed.has(o)));
    const [tailscale] = await Promise.all([
      this.#o.tailscale().catch((): DiscoveredServer[] => []),
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      this.#o.onScan?.().catch(() => undefined),
      mapLimit(this.#lan.origins(), 16, async (origin) => {
        const r = await this.#probe(origin);
        if (r.kind === "ade") {
          const old = this.#lan.list().find((e) => e.origin === origin);
          this.#lan.upsert({ origin, name: r.hello?.name || old?.name || displayOf(origin), version: r.hello?.version ?? old?.version ?? "", display: displayOf(origin) });
        }
      }),
      mapLimit(retry, 16, (s) => this.#confirm(s)),
    ]);
    if (!this.#running) return;
    this.#tailscale = tailscale;
    this.#prune();
    this.#o.onChange();
  }
}
