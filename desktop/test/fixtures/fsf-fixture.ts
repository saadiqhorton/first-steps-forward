// A small ADE-like HTTP server on an ephemeral port, for unit and e2e tests. It serves an
// HTML page titled ADE. With `auth: true` it behaves like ADE behind `--remote`: its API
// answers 401 { authRequired } until the browser has the cookie, the page then shows an
// unlock screen, and `/?token=<token>` signs in and redirects to `/` (ADR 0004).
import http from "node:http";
import type { AddressInfo } from "node:net";

export type Fixture = {
  origin: string;
  port: number;
  close(): Promise<void>;
  hits: string[];
  /** Sessions the fixture reports as waiting for you (pending approval) in /api/bootstrap. */
  setPending(n: number): void;
  /** Requests to /api/update* and /api/customize/update/*, with their JSON bodies. */
  updateRequests: { method: string; path: string; body: unknown }[];
  /** POST /api/shutdown bodies, in order. */
  shutdownRequests: unknown[];
  /** Agents working, for the shutdown route's 409. */
  setWorking(n: number): void;
};

export type FixtureOptions = {
  name?: string;
  auth?: boolean;
  token?: string;
  /** Not ADE: a page with some other title. */
  title?: string;
  /** Origin that the page's "off-origin" link and navigation button point at. */
  otherOrigin?: string;
  port?: number;
  /** Answer `GET /api/hello` like a current ADE. Without it the route is a 404 (an older ADE). */
  hello?: boolean | { name?: string; version?: string; pairing?: boolean; tls?: boolean };
  /**
   * Answer POST /api/shutdown like ADE (src/local/routes/shutdown.mjs) and say so in the hello:
   * 409 with `working` unless forced, else 202 and the server closes. `onShutdown` runs after.
   */
  shutdown?: { working?: number; onShutdown?: () => void };
  /** Agents ADE lists in /api/bootstrap, and their models by agent id (`/api/agents/:id/models`). */
  agents?: { id: string; name: string; installed: boolean; signedIn: boolean }[];
  models?: Record<string, { id: string; label?: string }[]>;
  /** Sessions waiting on you at start. */
  pending?: number;
  /**
   * Answer `/api/update` like ADE (src/local/self-update.mjs). `latest` newer than `version` is an
   * offer; `canUpdate: false` with `message` is a source checkout. Starting walks installing,
   * waiting, restarting, a short outage, then idle on the new version, `stepMs` apart.
   */
  update?: {
    version?: string;
    latest?: string;
    canUpdate?: boolean;
    message?: string;
    stepMs?: number;
    /** An npx ADE: nothing installs in place; the update is starting it again with @latest. */
    npx?: boolean;
    /** Customize could not re-apply these kept changes: the update needs you (retry, skip, stay). */
    needsYou?: { from: string; to: string; changes: { id: string; title: string; reason: string; agentId: string }[] };
    /** Customize's retry route answers 400 with this. */
    rejectRetry?: string;
  };
};

const page = (o: Required<Pick<FixtureOptions, "name" | "auth">> & { title: string; otherOrigin: string }) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${o.title}</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; padding: 24px 32px; background: Canvas; color: CanvasText; }
  h1 { font-size: 22px; margin: 0 0 8px; } .muted { opacity: .7 } a, button { margin-right: 12px; }
  .card { border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); border-radius: 12px; padding: 16px; margin-top: 16px; max-width: 520px; }
</style></head>
<body>
  <h1 id="name">${o.name}</h1>
  <p class="muted">Fixture FSF for FSF Desktop tests.</p>
  <div id="app" class="card">Loading…</div>
  <p class="card">
    <input id="draft" placeholder="Type to keep state" aria-label="draft">
    <a id="ext" href="https://example.com/docs" target="_blank" rel="noopener">External docs</a>
    <a id="off" href="${o.otherOrigin}/">Other origin</a>
    <a id="same" href="/page2">Same origin</a>
    <button id="nav-off" type="button">Navigate away</button>
    <button id="open-win" type="button">Open window</button>
  </p>
<script>
  document.getElementById("nav-off").onclick = () => { location.href = ${JSON.stringify(o.otherOrigin + "/")}; };
  document.getElementById("open-win").onclick = () => { window.open("https://example.com/popup", "_blank"); };
  fetch("/api/bootstrap").then(async (r) => {
    const app = document.getElementById("app");
    if (r.status === 401 && (await r.json()).authRequired) {
      app.innerHTML = '<h2 id="unlock-title">Unlock FSF</h2><p>Enter the access token for this FSF.</p><input id="token" aria-label="Access token"> <button id="unlock">Unlock</button>';
      document.getElementById("unlock").onclick = async () => {
        const res = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: document.getElementById("token").value }) });
        if (res.ok) location.reload();
      };
      return;
    }
    app.innerHTML = '<p id="signed-in">Signed in. Projects: 1.</p>';
  });
</script></body></html>`;

export async function startFixture(opts: FixtureOptions = {}): Promise<Fixture> {
  const name = opts.name ?? "fixture";
  const auth = opts.auth ?? false;
  const token = opts.token ?? "good-token";
  const hits: string[] = [];
  let pending = opts.pending ?? 0;
  const hello = opts.hello === true ? {} : opts.hello || null;
  const up = {
    running: opts.update?.version ?? "0.1.17",
    installed: opts.update?.version ?? "0.1.17",
    latest: opts.update?.latest ?? null,
    state: "idle",
    target: null as string | null,
    down: false,
    error: null as string | null,
  };
  let cust: { from: string; to: string; status: string; changes: Record<string, unknown>[] } | null = opts.update?.needsYou
    ? {
        from: opts.update.needsYou.from,
        to: opts.update.needsYou.to,
        status: "needs-you",
        changes: opts.update.needsYou.changes.map((c) => ({ ...c, status: "needs-you" })),
      }
    : null;
  const updateRequests: Fixture["updateRequests"] = [];
  const shutdownRequests: unknown[] = [];
  let working = opts.shutdown?.working ?? 0;
  const npx = opts.update?.npx === true;
  const updateStatus = () => ({
    version: up.running,
    installedVersion: up.installed,
    kind: npx ? "npx" : opts.update?.canUpdate === false ? "checkout" : "npm",
    canUpdate: !npx && opts.update?.canUpdate !== false,
    updateBy: npx ? "restart-npx" : opts.update?.canUpdate === false ? null : "install",
    message: npx
      ? "This FSF runs through npx: it updates when it starts again with `npx @dezignerdrugz/first-steps-forward@latest` on its computer."
      : opts.update?.canUpdate === false
        ? (opts.update.message ?? null)
        : null,
    latest: opts.update?.canUpdate === false ? null : up.latest,
    updateAvailable: opts.update?.canUpdate !== false && up.latest !== null && up.latest !== up.installed,
    checkedAt: null,
    checkError: null,
    canRestart: true,
    state: cust?.status === "needs-you" ? "needs-you" : cust ? "reapplying" : up.state,
    customize: cust,
    target: cust ? cust.to : up.target,
    error: up.error,
    waitingFor: up.state === "waiting" ? 1 : 0,
  });
  const walk = async () => {
    const step = opts.update?.stepMs ?? 300;
    const pause = () => new Promise((r) => setTimeout(r, step));
    up.target = up.latest;
    up.state = "installing";
    await pause();
    up.installed = up.latest ?? up.installed;
    up.state = "waiting";
    await pause();
    up.state = "restarting";
    await pause();
    up.down = true;
    await pause();
    up.down = false;
    up.running = up.installed;
    up.state = "idle";
    up.target = null;
  };
  const signedIn = (req: http.IncomingMessage) => !auth || (req.headers.cookie ?? "").includes(`fsf_token=${token}`);
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/" || url.pathname === "/page2") {
      if (auth && url.searchParams.has("token")) {
        const ok = url.searchParams.get("token") === token;
        res.writeHead(302, { location: url.pathname, ...(ok ? { "set-cookie": `fsf_token=${token}; HttpOnly; Path=/; SameSite=Lax` } : {}) });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(
        page({
          name: url.pathname === "/page2" ? `${name} page 2` : name,
          auth,
          title: opts.title ?? `${name} · First Steps Forward`,
          otherOrigin: opts.otherOrigin ?? "http://127.0.0.1:9",
        }),
      );
    }
    if (url.pathname === "/api/hello" && hello) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          fsf: true,
          name: hello.name ?? name,
          version: hello.version ?? opts.update?.version ?? "0.1.17",
          pairing: hello.pairing ?? false,
          tls: hello.tls ?? false,
          ...(opts.shutdown ? { canShutdown: true } : {}),
        }),
      );
    }
    if (url.pathname === "/api/shutdown" && opts.shutdown && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      return void req.on("end", () => {
        let body: { force?: unknown } = {};
        try {
          body = raw ? (JSON.parse(raw) as typeof body) : {};
        } catch {
          /* bad json */
        }
        shutdownRequests.push(body);
        res.setHeader("content-type", "application/json");
        if (working > 0 && body.force !== true) {
          res.statusCode = 409;
          res.end(JSON.stringify({ error: `${working} agents are working. Stopping FSF stops them.`, working }));
          return;
        }
        res.statusCode = 202;
        res.end(JSON.stringify({ ok: true, stopping: true, working }));
        setImmediate(() => {
          server.closeAllConnections();
          server.close(() => opts.shutdown?.onShutdown?.());
        });
      });
    }
    if (url.pathname === "/api/bootstrap") {
      if (!signedIn(req)) {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "FSF requires its access token for requests from other machines.", authRequired: true }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({
        projects: [{ id: "p1" }],
        sessions: [
          { id: "s0", projectId: "p1", status: "working" },
          ...Array.from({ length: pending }, (_, i) => ({ id: `w${i}`, projectId: "p1", status: "working", pendingPermissions: [{ id: `perm${i}`, kind: "tool" }] })),
        ],
        agents: opts.agents ?? [],
      }));
    }
    if (url.pathname === "/api/auth" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      return void req.on("end", () => {
        let ok = false;
        try {
          ok = JSON.parse(body).token === token;
        } catch {
          /* bad json */
        }
        res.writeHead(ok ? 200 : 401, {
          "content-type": "application/json",
          ...(ok ? { "set-cookie": `fsf_token=${token}; HttpOnly; Path=/; SameSite=Lax` } : {}),
        });
        res.end(JSON.stringify({ ok }));
      });
    }
    if (url.pathname.startsWith("/api/agents/") && url.pathname.endsWith("/models")) {
      const agent = url.pathname.split("/")[3] ?? "";
      const models = opts.models?.[agent];
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(models ? { available: true, models } : { available: false, hint: "You can still enter a model id manually." }));
    }
    if (opts.update && url.pathname.startsWith("/api/customize/update/") && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      return void req.on("end", () => {
        const action = url.pathname.split("/")[4];
        let body: unknown = null;
        try {
          body = raw ? JSON.parse(raw) : null;
        } catch {
          /* not json */
        }
        updateRequests.push({ method: "POST", path: url.pathname, body });
        const send = (status: number, json: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(json));
        };
        if (!cust) return send(409, { error: "Nothing to do." });
        if (action === "retry" && opts.update?.rejectRetry) return send(400, { error: opts.update.rejectRetry });
        const b = (body ?? {}) as { agentId?: string; model?: string };
        if (action === "stay") {
          up.state = "idle";
          cust = null;
          return send(200, { update: null });
        }
        const to = cust.to;
        cust = { ...cust, status: "applying", changes: cust.changes.map((c) => ({ ...c, status: "applying", chosen: true, ...(b.agentId ? { agentId: b.agentId } : {}), ...(b.model ? { model: b.model } : {}) })) };
        setTimeout(() => {
          cust = null;
          up.installed = to;
          up.running = to;
          up.state = "idle";
        }, (opts.update?.stepMs ?? 300) * 3);
        return send(202, { update: cust });
      });
    }
    if (opts.update && url.pathname.startsWith("/api/update")) {
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        return res.end(JSON.stringify(body));
      };
      if (up.down) return json(503, { error: "restarting" });
      // ADE's Origin fence: absent, or exactly this server's own address.
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== `http://${req.headers.host}`) return json(403, { error: "Origin not allowed." });
      if (!signedIn(req)) return json(403, { error: "FSF can be updated only from this machine or from a paired device." });
      updateRequests.push({ method: req.method ?? "GET", path: url.pathname, body: null });
      if (url.pathname === "/api/update" && req.method === "GET") return json(200, updateStatus());
      if (url.pathname === "/api/update/check" && req.method === "POST") return json(200, updateStatus());
      if (url.pathname === "/api/update/start" && req.method === "POST") {
        const now = updateStatus();
        if (!now.canUpdate) return json(409, { ...now, error: now.message });
        if (up.state === "idle" && now.updateAvailable) void walk();
        return json(202, updateStatus());
      }
    }
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    port,
    hits,
    updateRequests,
    shutdownRequests,
    setWorking: (n) => {
      working = n;
    },
    setPending: (n) => {
      pending = n;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A port nothing listens on: bind an ephemeral port, then release it. */
export async function deadPort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}
