// Saved servers: JSON in the app's userData. No secrets: a server is an id, a name, how to reach
// it (its transport), when it was last used, its place on the rail and whether it is on the rail.
// FSF's own sign-in cookie lives in that server's session partition, not here.
//
// File versions: 1 kept the origin as `url`; 2 keeps `transport`. A version 1 file is migrated on
// load (its exact text is backed up once, at the first save). A file from a newer version is moved
// aside as `servers.json.v<N>-unreadable` and never overwritten.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isLoopbackHost } from "../shared/address.ts";
import type { ServerTransport } from "../shared/types.ts";
import { SSH_DEFAULT_PORT } from "./ssh/args.ts";

export type SavedServer = {
  id: string;
  name: string;
  transport: ServerTransport;
  lastUsed: string | null;
  order: number;
  onRail: boolean;
  /** FSF's version from its hello, when it had one (used to recognise the same server). */
  version?: string;
  /** Opened by pairing (FSF password), not a sign-in link: no key this run means "ask again". */
  viaPairing?: boolean;
};

const VERSION = 2;
type FileShape = { version: typeof VERSION; servers: SavedServer[] };

export const LOCAL_ID = "local";
const ID = /^[a-z0-9-]{1,64}$/;
const ORIGIN = /^https?:\/\/[^/?#]+$/;
const SSH_TARGET = /^[A-Za-z0-9._@-]+$/;

const isPort = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535;

/** The origin a server is loaded from. ssh servers load through their tunnel on loopback. */
export function loadOrigin(server: Pick<SavedServer, "transport">): string {
  const t = server.transport;
  return t.kind === "direct" ? t.origin : `http://127.0.0.1:${t.localPort}`;
}

/** The ssh port of an ssh transport. A saved entry without one (written before sshPort) is 22. */
export function sshPortOf(t: { sshPort?: number }): number {
  return t.sshPort ?? SSH_DEFAULT_PORT;
}

function validTransport(value: unknown): value is ServerTransport {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  if (t["kind"] === "direct") return typeof t["origin"] === "string" && ORIGIN.test(t["origin"]);
  if (t["kind"] === "ssh") {
    const target = t["target"];
    return (
      typeof target === "string" &&
      SSH_TARGET.test(target) &&
      !target.startsWith("-") &&
      (t["sshPort"] === undefined || isPort(t["sshPort"])) &&
      (t["useSshConfig"] === undefined || t["useSshConfig"] === true) &&
      isPort(t["remotePort"]) &&
      isPort(t["localPort"])
    );
  }
  return false;
}

/** The key that makes two transports the same place to reach (one saved record per key). */
function transportKey(t: ServerTransport): string {
  return t.kind === "direct" ? `url:${t.origin}` : `ssh:${t.target}:${sshPortOf(t)}:${t.remotePort}:${t.useSshConfig ? "config" : "explicit"}`;
}

/** Keys one record is known by; a later record sharing any of them is dropped on load. */
function dedupeKeys(s: Pick<SavedServer, "id" | "transport">): string[] {
  return [`id:${s.id}`, transportKey(s.transport)];
}

function isSaved(value: unknown): value is SavedServer {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s["id"] === "string" &&
    ID.test(s["id"]) &&
    typeof s["name"] === "string" &&
    validTransport(s["transport"]) &&
    (s["lastUsed"] === null || typeof s["lastUsed"] === "string") &&
    typeof s["order"] === "number" &&
    typeof s["onRail"] === "boolean" &&
    (s["version"] === undefined || typeof s["version"] === "string") &&
    (s["viaPairing"] === undefined || typeof s["viaPairing"] === "boolean")
  );
}

/** An ssh record saved before sshPort existed reads as the default port (22), so every reader sees a port. */
function withSshPort(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const transport = (value as Record<string, unknown>)["transport"];
  if (!transport || typeof transport !== "object" || (transport as Record<string, unknown>)["kind"] !== "ssh") return value;
  if ((transport as Record<string, unknown>)["sshPort"] !== undefined) return value;
  return { ...value, transport: { ...transport, sshPort: SSH_DEFAULT_PORT } };
}

/** v1 kept the origin as `url`; a v1 record becomes a direct transport before it is checked. */
function fromV1(value: unknown): unknown {
  if (!value || typeof value !== "object" || "transport" in value) return value;
  const { url, ...rest } = value as Record<string, unknown>;
  return { ...rest, transport: { kind: "direct", origin: url } };
}

function copy(s: SavedServer): SavedServer {
  return { ...s, transport: { ...s.transport } };
}

export class ServerStore {
  readonly file: string;
  #servers: SavedServer[] = [];
  #now: () => Date;
  /** The v1 file's exact text, until the first save has written its one-time backup. */
  #v1Text: string | null = null;
  /** Set when a newer file could not be moved aside: saving would overwrite it, so saving refuses. */
  #blocked: string | null = null;

  constructor(dir: string, { now = () => new Date() }: { now?: () => Date } = {}) {
    this.file = path.join(dir, "servers.json");
    this.#now = now;
    this.#load();
  }

  /** Move the file aside under `target` (a suffix if that name is taken). False if it could not move. */
  #setAside(target: string): boolean {
    const dest = existsSync(target) ? `${target}-${Date.now()}` : target;
    try {
      renameSync(this.file, dest);
      return true;
    } catch {
      return false;
    }
  }

  #load() {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch {
      this.#servers = [];
      return;
    }
    let data: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Not an object.");
      data = parsed as Record<string, unknown>;
    } catch {
      // Keep the unreadable file for inspection and start empty rather than crash.
      this.#setAside(`${this.file}.corrupt-${Date.now()}`);
      this.#servers = [];
      return;
    }
    const version = data["version"] ?? 1;
    if (typeof version === "number" && Number.isInteger(version) && version > VERSION) {
      // Written by a newer FSF Desktop. Keep it byte for byte; a save must never replace it.
      const moved = this.#setAside(`${this.file}.v${version}-unreadable`);
      if (!moved)
        this.#blocked = `${this.file} is from a newer FSF Desktop and could not be moved aside, so nothing was saved.`;
      this.#servers = [];
      return;
    }
    if (version !== 1 && version !== VERSION) {
      this.#setAside(`${this.file}.corrupt-${Date.now()}`);
      this.#servers = [];
      return;
    }
    if (version === 1) this.#v1Text = text;
    const raw = Array.isArray(data["servers"]) ? data["servers"] : [];
    const list = (version === 1 ? raw.map(fromV1) : raw.map(withSshPort)).filter(isSaved);
    // One record per id and per place to reach; the first one wins.
    const seen = new Set<string>();
    this.#servers = list.filter((s) => {
      const keys = dedupeKeys(s);
      if (keys.some((k) => seen.has(k))) return false;
      keys.forEach((k) => seen.add(k));
      return true;
    });
  }

  #save() {
    if (this.#blocked) throw new Error(this.#blocked);
    mkdirSync(path.dirname(this.file), { recursive: true });
    if (this.#v1Text !== null) {
      // The one-time backup of the version 1 file, written before the first save replaces it.
      try {
        writeFileSync(`${this.file}.v1.bak`, this.#v1Text, { mode: 0o600, flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      this.#v1Text = null;
    }
    const tmp = `${this.file}.${process.pid}.tmp`;
    const data: FileShape = { version: VERSION, servers: this.#servers };
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  list(): SavedServer[] {
    return this.#servers.map(copy);
  }

  /** Servers on the rail, in rail order. */
  rail(): SavedServer[] {
    return this.list()
      .filter((s) => s.onRail)
      .sort((a, b) => a.order - b.order);
  }

  get(id: string): SavedServer | undefined {
    const s = this.#servers.find((x) => x.id === id);
    return s && copy(s);
  }

  /** The saved direct server with this origin. */
  findByUrl(origin: string): SavedServer | undefined {
    const s = this.#servers.find((x) => x.transport.kind === "direct" && x.transport.origin === origin);
    return s && copy(s);
  }

  #nextOrder() {
    return this.#servers.reduce((max, s) => Math.max(max, s.order), -1) + 1;
  }

  /**
   * Add a server by how it is reached, or return the one already saved for it. `id` is only for
   * This computer, whose id is fixed; others get a random, stable id.
   */
  upsert({
    name,
    transport,
    id,
    version,
  }: {
    name: string;
    transport: ServerTransport;
    id?: string;
    version?: string;
  }): SavedServer {
    if (!validTransport(transport)) throw new Error("Not a server address this app can save.");
    const key = transportKey(transport);
    const existing =
      (id && this.#servers.find((s) => s.id === id)) || this.#servers.find((s) => transportKey(s.transport) === key);
    if (existing) {
      existing.transport = { ...transport };
      if (version && existing.version !== version) existing.version = version;
      this.#save();
      return copy(existing);
    }
    const server: SavedServer = {
      id: id ?? randomUUID(),
      name: name.slice(0, 120) || (transport.kind === "direct" ? transport.origin : transport.target),
      transport: { ...transport },
      lastUsed: null,
      order: this.#nextOrder(),
      onRail: false,
      ...(version ? { version } : {}),
    };
    this.#servers.push(server);
    this.#save();
    return copy(server);
  }

  markPaired(id: string): void {
    const s = this.#servers.find((x) => x.id === id);
    if (!s || s.viaPairing) return;
    s.viaPairing = true;
    this.#save();
  }

  /**
   * Move a direct server to a new origin (an http server that was paired is now its https origin).
   * False for an ssh server, an invalid origin, or an origin another server already has.
   */
  setUrl(id: string, origin: string): boolean {
    if (!ORIGIN.test(origin)) return false;
    const s = this.#servers.find((x) => x.id === id);
    if (!s || s.transport.kind !== "direct") return false;
    if (this.#servers.some((x) => x.id !== id && transportKey(x.transport) === `url:${origin}`)) return false;
    if (s.transport.origin !== origin) {
      s.transport = { kind: "direct", origin };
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

/**
 * The direct server a pairing saves under: the one the prompt was opened for when that one is direct,
 * else the direct one with this origin, else a new one. An ssh server is never rewritten as direct:
 * its transport is a tunnel, and pairing applies only to direct servers.
 */
export function serverForPairing(
  store: ServerStore,
  p: { serverId: string | null; name: string; origin: string; version?: string },
): SavedServer {
  const byId = p.serverId ? store.get(p.serverId) : undefined;
  const existing = byId?.transport.kind === "direct" ? byId : store.findByUrl(p.origin);
  const transport: ServerTransport = { kind: "direct", origin: p.origin };
  const version = p.version ? { version: p.version } : {};
  if (existing) {
    store.setUrl(existing.id, p.origin);
    return store.upsert({ name: existing.name, transport, id: existing.id, ...version });
  }
  return store.upsert({ name: p.name, transport, ...version });
}

/**
 * The saved direct servers on this computer's loopback, other than This computer. An ssh server's
 * loopback origin is its tunnel's local port, not a server to learn a version from or save again.
 */
export function directLoopbackServers(servers: SavedServer[]): SavedServer[] {
  return servers.filter(
    (s) => s.id !== LOCAL_ID && s.transport.kind === "direct" && isLoopbackHost(new URL(s.transport.origin).hostname),
  );
}
