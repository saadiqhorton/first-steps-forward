// Saved servers: JSON in the app's userData. No secrets: a server is an id, a name, an
// origin, when it was last used, its place on the rail and whether it is on the rail.
// ADE's own sign-in cookie lives in that server's session partition, not here.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export type SavedServer = {
  id: string;
  name: string;
  url: string;
  lastUsed: string | null;
  order: number;
  onRail: boolean;
  /** ADE's version from its hello, when it had one (used to recognise the same server). */
  version?: string;
  /** Opened by pairing (ADE password), not a sign-in link: no key this run means "ask again". */
  viaPairing?: boolean;
};

type FileShape = { version: 1; servers: SavedServer[] };

export const LOCAL_ID = "local";
const ID = /^[a-z0-9-]{1,64}$/;

function isSaved(value: unknown): value is SavedServer {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s["id"] === "string" &&
    ID.test(s["id"]) &&
    typeof s["name"] === "string" &&
    typeof s["url"] === "string" &&
    /^https?:\/\/[^/?#]+$/.test(s["url"]) &&
    (s["lastUsed"] === null || typeof s["lastUsed"] === "string") &&
    typeof s["order"] === "number" &&
    typeof s["onRail"] === "boolean" &&
    (s["version"] === undefined || typeof s["version"] === "string") &&
    (s["viaPairing"] === undefined || typeof s["viaPairing"] === "boolean")
  );
}

export class ServerStore {
  readonly file: string;
  #servers: SavedServer[] = [];
  #now: () => Date;

  constructor(dir: string, { now = () => new Date() }: { now?: () => Date } = {}) {
    this.file = path.join(dir, "servers.json");
    this.#now = now;
    this.#load();
  }

  #load() {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch {
      this.#servers = [];
      return;
    }
    try {
      const data = JSON.parse(text) as Partial<FileShape>;
      const list = Array.isArray(data.servers) ? data.servers.filter(isSaved) : [];
      // One record per id and per origin; the first one wins.
      const seen = new Set<string>();
      this.#servers = list.filter((s) => {
        const keys = [`id:${s.id}`, `url:${s.url}`];
        if (keys.some((k) => seen.has(k))) return false;
        keys.forEach((k) => seen.add(k));
        return true;
      });
    } catch {
      // Keep the unreadable file for inspection and start empty rather than crash.
      try {
        renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      } catch {
        /* already gone */
      }
      this.#servers = [];
    }
  }

  #save() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    const data: FileShape = { version: 1, servers: this.#servers };
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  list(): SavedServer[] {
    return this.#servers.map((s) => ({ ...s }));
  }

  /** Servers on the rail, in rail order. */
  rail(): SavedServer[] {
    return this.list()
      .filter((s) => s.onRail)
      .sort((a, b) => a.order - b.order);
  }

  get(id: string): SavedServer | undefined {
    const s = this.#servers.find((x) => x.id === id);
    return s && { ...s };
  }

  findByUrl(url: string): SavedServer | undefined {
    const s = this.#servers.find((x) => x.url === url);
    return s && { ...s };
  }

  #nextOrder() {
    return this.#servers.reduce((max, s) => Math.max(max, s.order), -1) + 1;
  }

  /**
   * Add a server by origin, or return the one already saved for it. `id` is only for
   * This computer, whose id is fixed; others get a random, stable id.
   */
  upsert({ name, url, id, version }: { name: string; url: string; id?: string; version?: string }): SavedServer {
    if (!/^https?:\/\/[^/?#]+$/.test(url)) throw new Error(`Not an origin: ${url}`);
    const existing = (id && this.#servers.find((s) => s.id === id)) || this.#servers.find((s) => s.url === url);
    if (existing) {
      if (existing.url !== url) existing.url = url;
      if (version && existing.version !== version) existing.version = version;
      this.#save();
      return { ...existing };
    }
    const server: SavedServer = {
      id: id ?? randomUUID(),
      name: name.slice(0, 120) || url,
      url,
      lastUsed: null,
      order: this.#nextOrder(),
      onRail: false,
      ...(version ? { version } : {}),
    };
    this.#servers.push(server);
    this.#save();
    return { ...server };
  }

  markPaired(id: string): void {
    const s = this.#servers.find((x) => x.id === id);
    if (!s || s.viaPairing) return;
    s.viaPairing = true;
    this.#save();
  }

  /** Move a server to a new origin (an http server that was paired is now its https origin). */
  setUrl(id: string, url: string): boolean {
    if (!/^https?:\/\/[^/?#]+$/.test(url)) return false;
    const s = this.#servers.find((x) => x.id === id);
    if (!s || this.#servers.some((x) => x.id !== id && x.url === url)) return false;
    if (s.url !== url) {
      s.url = url;
      this.#save();
    }
    return true;
  }

  /** Mark used now and put it on the rail (at the end, if it wasn't there). */
  touch(id: string): void {
    const s = this.#servers.find((x) => x.id === id);
    if (!s) return;
    s.lastUsed = this.#now().toISOString();
    if (!s.onRail) {
      s.onRail = true;
      s.order = this.#nextOrder();
    }
    this.#save();
  }

  setOnRail(id: string, onRail: boolean): void {
    const s = this.#servers.find((x) => x.id === id);
    if (!s || s.onRail === onRail) return;
    s.onRail = onRail;
    this.#save();
  }

  remove(id: string): boolean {
    const before = this.#servers.length;
    this.#servers = this.#servers.filter((s) => s.id !== id);
    if (this.#servers.length === before) return false;
    this.#save();
    return true;
  }

  /** Recently used servers, newest first, This computer excluded. */
  recent(limit = 6): SavedServer[] {
    return this.list()
      .filter((s) => s.id !== LOCAL_ID)
      .sort((a, b) => (b.lastUsed ?? "").localeCompare(a.lastUsed ?? "") || a.order - b.order)
      .slice(0, limit);
  }
}
