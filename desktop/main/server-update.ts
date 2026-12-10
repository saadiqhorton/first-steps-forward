// Updating the ADE servers this app is connected to. The server owns the update (its
// `/api/update`, src/local/self-update.mjs: npm install, then restart once no agent is working);
// this module only asks for its status, starts it, and follows it through the restart. Requests
// go through that server's own partition session (its cookies, and for a paired server its
// pinned certificate), so a server that does not trust this device just answers 403 and shows
// nothing: there is no unauthenticated route and no second credential.
import type { Answer, ServerAgent, ServerModels, ServerUpdateChange, ServerUpdateInfo, StopLocalResult, UpdateChoice } from "../shared/types.ts";

/** What `GET /api/update` says (the fields used here). */
export type ServerUpdateStatus = {
  version: string;
  installedVersion: string;
  canUpdate: boolean;
  message: string | null;
  latest: string | null;
  latestLabel?: string | null;
  updateAvailable: boolean;
  checkError: string | null;
  canRestart: boolean;
  restartHint?: string;
  /** How a newer version gets there: /api/update/start, or (npx) starting it again with @latest. */
  updateBy?: "install" | "restart-npx" | null;
  state: "idle" | "installing" | "reapplying" | "needs-you" | "waiting" | "restarting" | "installed" | "failed";
  target: string | null;
  error: string | null;
  waitingFor: number;
  outcome?: { stayed: string } | null;
  /** Customize's own update, when kept changes are being re-applied onto the new version. */
  customize?: {
    from: string;
    to: string;
    status: string;
    changes: { id: string; title: string; status: string; reason?: string; agentId?: string; model?: string; chosen?: boolean }[];
  } | null;
};

export type Init = { method?: string; body?: unknown };
export type Request = (path: string, init?: Init) => Promise<Response>;
export type Get = (id: string, path: string, init?: Init) => Promise<Response>;

const FETCH_TIMEOUT_MS = 8000;
export const IDLE: ServerUpdateInfo = { available: null, note: null, phase: "idle", target: null, message: null, needsYou: null };

/** Fetch with a server's own session. */
export function requestOf(fetchImpl: typeof fetch, origin: string): Request {
  return (path, init) =>
    fetchImpl(new URL(path, origin), {
      method: init?.method ?? "GET",
      // ADE's Origin fence wants a request's Origin to match its own address (or be absent).
      headers: {
        accept: "application/json",
        ...(init?.method === "POST" ? { origin: new URL(origin).origin } : {}),
        ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
}

function isStatus(value: unknown): value is ServerUpdateStatus {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v["version"] === "string" && typeof v["canUpdate"] === "boolean" && typeof v["state"] === "string";
}

async function readStatus(res: Response): Promise<ServerUpdateStatus | null> {
  try {
    const body: unknown = await res.json();
    return isStatus(body) ? body : null;
  } catch {
    return null;
  }
}

/** The changes Customize could not re-apply, with the agent and model each last used. */
function needsYouOf(s: ServerUpdateStatus): ServerUpdateInfo["needsYou"] {
  const c = s.customize;
  if (!c || c.status !== "needs-you") return null;
  const changes: ServerUpdateChange[] = c.changes
    .filter((x) => x.status === "needs-you")
    .map((x) => ({ id: x.id, title: x.title, reason: x.reason ?? null, agentId: x.agentId ?? null, model: x.model ?? null }));
  return { from: c.from, to: c.to, changes };
}

/**
 * Display for one status answer when nothing is running from here. `local`: the server is this
 * computer's ADE, so an npx one can be updated from here by starting it again with @latest.
 */
export function infoFromStatus(s: ServerUpdateStatus, local = false): ServerUpdateInfo {
  const needsYou = needsYouOf(s);
  if (needsYou) return { ...IDLE, phase: "needs-you", target: s.target ?? needsYou.to, needsYou, available: s.latestLabel ?? s.latest };
  if (s.updateBy === "restart-npx") {
    const newer = s.updateAvailable ? (s.latestLabel ?? s.latest) : null;
    if (local) return { ...IDLE, available: newer, npx: true };
    return { ...IDLE, note: newer ? `ADE ${newer} is available. ${s.message ?? ""}`.trim() : s.message };
  }
  if (!s.canUpdate) return { ...IDLE, note: s.message };
  return { ...IDLE, available: s.updateAvailable ? (s.latestLabel ?? s.latest) : null };
}

/** "Trying again with <Agent> · <model>", when a change is being retried with a chosen agent. */
function retryingLine(s: ServerUpdateStatus, names: Map<string, string>): string | null {
  const c = s.customize?.changes.find((x) => x.status === "applying" && x.chosen);
  if (!c?.agentId) return null;
  return `Trying again with ${names.get(c.agentId) ?? c.agentId}${c.model ? ` · ${c.model}` : ""}`;
}

/** The same rule ADE uses to decide whether an agent can be tried (src/shared/agent-availability.mjs). */
export function agentReadiness(a: { id?: unknown; installed?: unknown; signedIn?: unknown }): { ready: boolean; reason: string | null } {
  if (!a.installed) return { ready: false, reason: "Not installed" };
  if (!a.signedIn && a.id !== "opencode") return { ready: false, reason: "Not signed in" };
  return { ready: true, reason: null };
}

export type ServerUpdatesOptions = {
  get: Get;
  /** This server is this computer's ADE (an npx one is updated by restarting it here). */
  isLocal?: (id: string) => boolean;
  onChange(): void;
  /** How often to look while an update runs. */
  followMs?: number;
  /** Give up on a server that stays unreachable this long after the update started. */
  downMs?: number;
  /** How long "Updated to X" stays. */
  doneMs?: number;
};

export class ServerUpdates {
  #o: ServerUpdatesOptions;
  #info = new Map<string, ServerUpdateInfo>();
  #following = new Set<string>();
  #timers = new Set<NodeJS.Timeout>();
  /** Agent names by server, learned when the choices are shown. */
  #names = new Map<string, Map<string, string>>();

  constructor(o: ServerUpdatesOptions) {
    this.#o = o;
  }

  info(id: string): ServerUpdateInfo | null {
    const i = this.#info.get(id);
    return i && (i.available || i.note || i.phase !== "idle") ? { ...i } : null;
  }

  #infoOf(id: string, status: ServerUpdateStatus): ServerUpdateInfo {
    return infoFromStatus(status, this.#o.isLocal?.(id) ?? false);
  }

  #set(id: string, info: ServerUpdateInfo) {
    this.#info.set(id, info);
    this.#o.onChange();
  }

  #busy(id: string): boolean {
    return this.#following.has(id);
  }

  forget(id: string): void {
    this.#info.delete(id);
  }

  /** Ask a server whether a newer ADE exists (`force`: ask the npm registry now). */
  async check(id: string, force = false): Promise<void> {
    if (this.#busy(id)) return;
    try {
      const res = await this.#o.get(id, force ? "/api/update/check" : "/api/update", force ? { method: "POST" } : undefined);
      if (this.#busy(id)) return;
      if (res.status === 404) return this.#set(id, { ...IDLE, note: "This ADE is too old to update from here. Update it on that computer." });
      if (res.status === 401 || res.status === 403) return this.#set(id, IDLE);
      const status = res.ok ? await readStatus(res) : null;
      // "Updated to X" stays for its while; the page reloading after a restart checks again.
      if (this.#info.get(id)?.phase === "done") return;
      this.#set(id, status ? this.#infoOf(id, status) : IDLE);
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    } catch {
      /* unreachable: the rail already says so; keep what we knew */
    }
  }

  /**
   * An npx ADE on this computer: nothing is installed in place; `restart` stops it and starts
   * `npx …@latest`, and says which version answers then. Agents working: nothing changes and
   * `busy` goes back to the person to confirm.
   */
  async restartNpx(
    id: string,
    restart: () => Promise<{ ok: true; version: string | null } | { ok: false; working?: number; error: string }>,
  ): Promise<StopLocalResult> {
    const before = this.#info.get(id) ?? IDLE;
    if (this.#busy(id)) return { ok: false, kind: "failed", message: "The update is still running." };
    this.#following.add(id);
    const target = before.available;
    this.#set(id, { ...before, phase: "updating", target, message: "Restarting ADE with the latest version…" });
    try {
      const r = await restart();
      if (!r.ok && r.working !== undefined) {
        this.#set(id, before);
        return { ok: false, kind: "busy", working: r.working, message: r.error };
      }
      if (!r.ok) {
        this.#set(id, { ...before, phase: "failed", target, message: r.error });
        return { ok: false, kind: "failed", message: r.error };
      }
      if (target && r.version === target) this.#done(id, target, { ...IDLE, npx: true });
      else this.#set(id, { ...before, phase: "failed", target, message: `ADE restarted but is still on ${r.version ?? "an unknown version"}.` });
      return { ok: true };
    } finally {
      this.#following.delete(id);
    }
  }

  /** Start the update on a server and follow it until it is done, failed, or needs the person. */
  async start(id: string): Promise<void> {
    const before = this.#info.get(id) ?? IDLE;
    if (this.#busy(id)) return;
    this.#following.add(id);
    this.#set(id, { ...before, phase: "updating", target: before.available, message: "Starting the update…" });
    let target = before.available;
    try {
      const res = await this.#o.get(id, "/api/update/start", { method: "POST" });
      const status = await readStatus(res);
      if (!res.ok) {
        const error = status ? ((status as unknown as { error?: unknown }).error ?? null) : null;
        return this.#set(id, { ...before, phase: "failed", target, message: typeof error === "string" && error ? error : `The server refused (${res.status}).` });
      }
      target = status?.target ?? target;
      await this.#follow(id, target);
    } catch (e) {
      this.#set(id, { ...before, phase: "failed", target, message: `Couldn't reach the server: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      this.#following.delete(id);
    }
  }

  async #follow(id: string, target: string | null): Promise<void> {
    const followMs = this.#o.followMs ?? 1000;
    const downMs = this.#o.downMs ?? 180_000;
    let downSince: number | null = null;
    let wentDown = false;
    let idle = 0;
    const label = target ?? "the new version";
    for (;;) {
      let status: ServerUpdateStatus | null;
      try {
        const res = await this.#o.get(id, "/api/update");
        status = res.ok ? await readStatus(res) : null;
        // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
        if (!res.ok) await res.body?.cancel().catch(() => undefined);
      } catch {
        status = null;
      }
      if (!status) {
        wentDown = true;
        downSince ??= Date.now();
        if (Date.now() - downSince > downMs)
          return this.#set(id, { ...IDLE, phase: "failed", target, message: `Couldn't reach the server after the update started. It may still be restarting; select it on the rail to retry.` });
        this.#set(id, { ...IDLE, phase: "reconnecting", target, message: "Reconnecting…" });
      } else {
        downSince = null;
        switch (status.state) {
          case "reapplying":
            this.#set(id, {
              ...IDLE,
              phase: "updating",
              target,
              message: retryingLine(status, this.#names.get(id) ?? new Map()) ?? `Re-applying your changes to ADE ${label}…`,
            });
            break;
          case "needs-you":
            return this.#set(id, { ...this.#infoOf(id, status), phase: "needs-you", target, message: null });
          case "installing":
            this.#set(id, { ...IDLE, phase: "updating", target, message: `Installing ADE ${label}…` });
            break;
          case "waiting":
            this.#set(id, {
              ...IDLE,
              phase: "updating",
              target,
              message: `Updating… ADE will restart when agents are idle${status.waitingFor ? ` (${status.waitingFor} working)` : ""}.`,
            });
            break;
          case "restarting":
            this.#set(id, { ...IDLE, phase: "updating", target, message: "Restarting ADE…" });
            break;
          case "installed":
            return this.#set(id, {
              ...IDLE,
              phase: "installed",
              target,
              message: status.restartHint ? `Updated to ${label}. Restart ADE to finish: \`${status.restartHint}\`` : `Updated to ${label}. Restart ADE on that computer to finish.`,
            });
          case "failed":
            return this.#set(id, { ...this.#infoOf(id, status), phase: "failed", target, message: status.error ?? "The update failed." });
          case "idle":
            if (status.outcome?.stayed) return this.#stayed(id, status);
            if (target && status.installedVersion === target) return this.#done(id, target, this.#infoOf(id, status));
            if (wentDown || !target || ++idle > 10)
              return this.#set(id, { ...this.#infoOf(id, status), phase: "failed", target, message: `ADE restarted but is still on ${status.installedVersion}.` });
            // The server answered "idle" before it began: keep following.
            break;
        }
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          this.#timers.delete(t);
          resolve();
        }, followMs);
        this.#timers.add(t);
      });
    }
  }

  #stayed(id: string, status: ServerUpdateStatus) {
    this.#set(id, { ...this.#infoOf(id, status), phase: "done", target: null, message: `Staying on ${status.outcome?.stayed ?? status.installedVersion}. Your changes are as they were.` });
  }

  #done(id: string, target: string, after: ServerUpdateInfo) {
    this.#set(id, { ...IDLE, phase: "done", target, message: `Updated to ${target}` });
    const t = setTimeout(() => {
      this.#timers.delete(t);
      if (this.#info.get(id)?.phase === "done") this.#set(id, after);
    }, this.#o.doneMs ?? 30_000);
    t.unref();
    this.#timers.add(t);
  }

  /**
   * One of Customize's own choices for an update that needs you (its routes, through the same
   * session): retry with an optional agent and model, leave the change out, or stay. A rejection
   * is returned as the server worded it and the choices stay on screen.
   */
  async choose(id: string, choice: UpdateChoice): Promise<Answer<object>> {
    if (this.#busy(id)) return { ok: false, error: "The update is still running." };
    const before = this.#info.get(id) ?? IDLE;
    const { action, ...rest } = choice;
    const body = action === "stay" ? undefined : rest;
    let res: Response;
    try {
      res = await this.#o.get(id, `/api/customize/update/${choice.action}`, { method: "POST", ...(body ? { body } : {}) });
    } catch (e) {
      return { ok: false, error: `Couldn't reach the server: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!res.ok) {
      let error = `The server refused (${res.status}).`;
      try {
        const j = (await res.json()) as { error?: unknown };
        if (typeof j.error === "string" && j.error) error = j.error;
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      } catch {
        /* keep the status line */
      }
      return { ok: false, error };
    }
    // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
    await res.body?.cancel().catch(() => undefined);
    this.#following.add(id);
    this.#set(id, { ...before, phase: "updating", message: choice.action === "stay" ? "Staying on the current version…" : "Re-applying your changes…", needsYou: null });
    void this.#follow(id, before.target)
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      .catch(() => undefined)
      .finally(() => this.#following.delete(id));
    return { ok: true };
  }

  /** The agents the server can run (ADE's own /api/bootstrap list) and whether each is ready. */
  async agents(id: string): Promise<Answer<{ agents: ServerAgent[] }>> {
    try {
      const res = await this.#o.get(id, "/api/bootstrap");
      if (!res.ok) return { ok: false, error: `The server answered ${res.status}.` };
      const list = ((await res.json()) as { agents?: unknown }).agents;
      if (!Array.isArray(list)) return { ok: false, error: "The server listed no agents." };
      const agents: ServerAgent[] = [];
      const names = new Map<string, string>();
      for (const raw of list) {
        const a = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
        if (typeof a["id"] !== "string") continue;
        const name = typeof a["name"] === "string" ? a["name"] : a["id"];
        names.set(a["id"], name);
        agents.push({ id: a["id"], name, ...agentReadiness(a) });
      }
      this.#names.set(id, names);
      return { ok: true, agents };
    } catch (e) {
      return { ok: false, error: `Couldn't reach the server: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** An agent's models from ADE's own /api/agents/:id/models; none listed means a model id can be typed. */
  async models(id: string, agentId: string): Promise<Answer<ServerModels>> {
    try {
      const res = await this.#o.get(id, `/api/agents/${encodeURIComponent(agentId)}/models`);
      if (!res.ok) return { ok: false, error: `The server answered ${res.status}.` };
      const r = (await res.json()) as { available?: boolean; models?: { id?: unknown; label?: unknown }[]; hint?: unknown };
      const models = r.available && Array.isArray(r.models) ? r.models.filter((m) => typeof m.id === "string").map((m) => ({ id: m.id as string, label: typeof m.label === "string" ? m.label : (m.id as string) })) : [];
      return { ok: true, models, hint: typeof r.hint === "string" ? r.hint : null };
    } catch (e) {
      return { ok: false, error: `Couldn't reach the server: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  dispose(): void {
    for (const t of this.#timers) clearTimeout(t);
    this.#timers.clear();
  }
}
