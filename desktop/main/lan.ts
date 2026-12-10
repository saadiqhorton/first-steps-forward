// LAN discovery: browse `_ade._tcp` with bonjour-service (mDNS). A browse result is only
// a hint; the discovery layer confirms every one with ADE's own hello before showing it.
// The browser is an interface so tests can inject a fake (multicast is unreliable in CI).

export type LanService = {
  /** Stable id of the advertisement (its fqdn), used to match "down" to "up". */
  key: string;
  name: string;
  host: string;
  port: number;
  addresses: string[];
};

export type LanHandlers = {
  up(service: LanService): void;
  down(key: string): void;
  error(error: unknown): void;
};

export interface LanBrowser {
  start(handlers: LanHandlers): void;
  stop(): void;
}

type BonjourService = { fqdn?: string; name?: string; host?: string; port?: number; addresses?: string[] };
type BonjourBrowser = { on(event: string, fn: (s: BonjourService) => void): unknown; stop(): void };
type BonjourInstance = { find(opts: { type: string }): BonjourBrowser; destroy(): void };
type BonjourCtor = new (opts?: object, onError?: (error: unknown) => void) => BonjourInstance;

const toService = (s: BonjourService): LanService | null => {
  if (!s.fqdn || typeof s.port !== "number" || s.port < 1 || s.port > 65535) return null;
  return { key: s.fqdn, name: s.name ?? s.fqdn, host: s.host ?? "", port: s.port, addresses: s.addresses ?? [] };
};

/** The real thing. Importing bonjour-service only when it starts keeps tests off the multicast socket. */
export class BonjourLan implements LanBrowser {
  #bonjour: BonjourInstance | null = null;
  #browser: BonjourBrowser | null = null;
  #token = 0;

  start(h: LanHandlers): void {
    if (this.#bonjour) return;
    const token = ++this.#token;
    void import("bonjour-service")
      .then((mod) => {
        if (token !== this.#token) return; // stopped while loading
        const Bonjour = ((mod as { default?: unknown }).default ?? mod) as BonjourCtor;
        const bonjour = new Bonjour({}, (error) => h.error(error));
        this.#bonjour = bonjour;
        const browser = bonjour.find({ type: "ade" });
        this.#browser = browser;
        browser.on("up", (s) => {
          const service = toService(s);
          if (service) h.up(service);
        });
        browser.on("down", (s) => {
          if (s.fqdn) h.down(s.fqdn);
        });
      })
      .catch((error) => h.error(error));
  }

  stop(): void {
    this.#token++;
    try {
      this.#browser?.stop();
      this.#bonjour?.destroy();
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    } catch {
      /* already closed */
    }
    this.#browser = null;
    this.#bonjour = null;
  }
}

/** Test fake: `up`/`down` act like mDNS announcements; `fail` raises the multicast-blocked error. */
export class FakeLan implements LanBrowser {
  #handlers: LanHandlers | null = null;
  #services = new Map<string, LanService>();
  starts = 0;
  stops = 0;

  start(h: LanHandlers): void {
    this.starts++;
    this.#handlers = h;
    for (const s of this.#services.values()) h.up(s);
  }
  stop(): void {
    this.stops++;
    this.#handlers = null;
  }
  up(service: LanService): void {
    this.#services.set(service.key, service);
    this.#handlers?.up(service);
  }
  down(key: string): void {
    this.#services.delete(key);
    this.#handlers?.down(key);
  }
  fail(error: unknown): void {
    this.#handlers?.error(error);
  }
}
