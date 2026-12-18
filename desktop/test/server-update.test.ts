// Following a server's own update, against a scripted /api/update. No network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadiness, infoFromStatus, requestOf, ServerUpdates, type ServerUpdateStatus } from "../main/server-update.ts";

const base: ServerUpdateStatus = {
  version: "0.1.17",
  installedVersion: "0.1.17",
  canUpdate: true,
  message: null,
  latest: "0.1.18",
  updateAvailable: true,
  checkError: null,
  canRestart: true,
  state: "idle",
  target: null,
  error: null,
  waitingFor: 0,
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function make(script: (path: string, method: string) => Response | Error) {
  const calls: string[] = [];
  const u = new ServerUpdates({
    followMs: 1,
    downMs: 60,
    doneMs: 5,
    onChange: () => {},
    get: async (_id, path, init) => {
      const method = init?.method ?? "GET";
      calls.push(`${method} ${path}`);
      const r = script(path, method);
      if (r instanceof Error) throw r;
      return r;
    },
  });
  return { u, calls };
}

test("a server with a newer FSF shows it; one that can't update says why; no answer shows nothing", async () => {
  const a = make(() => json(200, base));
  await a.u.check("a");
  assert.equal(a.u.info("a")?.available, "0.1.18");
  const checkout = make(() => json(200, { ...base, canUpdate: false, updateAvailable: false, message: "This FSF runs from a source checkout. Update it there with `git pull`." }));
  await checkout.u.check("a");
  assert.deepEqual(checkout.u.info("a"), { available: null, note: "This FSF runs from a source checkout. Update it there with `git pull`.", phase: "idle", target: null, message: null, needsYou: null });
  for (const status of [401, 403]) {
    const denied = make(() => json(status, { error: "no" }));
    await denied.u.check("a");
    assert.equal(denied.u.info("a"), null, String(status));
  }
  const old = make(() => json(404, { error: "Not found." }));
  await old.u.check("a");
  assert.match(old.u.info("a")?.note ?? "", /too old/);
  const down = make(() => new Error("ECONNREFUSED"));
  await down.u.check("a");
  assert.equal(down.u.info("a"), null);
});

test("checking asks GET normally and POST /check when forced", async () => {
  const { u, calls } = make(() => json(200, base));
  await u.check("a");
  await u.check("a", true);
  assert.deepEqual(calls, ["GET /api/update", "POST /api/update/check"]);
});

test("update: installing, waiting for agents, reconnecting, then Updated to 0.1.18", async () => {
  const seen: string[] = [];
  const steps: (Response | Error)[] = [
    json(200, { ...base, state: "installing", target: "0.1.18" }),
    json(200, { ...base, installedVersion: "0.1.18", state: "waiting", target: "0.1.18", waitingFor: 2 }),
    json(200, { ...base, installedVersion: "0.1.18", state: "restarting", target: "0.1.18" }),
    new Error("ECONNREFUSED"),
    json(200, { ...base, version: "0.1.18", installedVersion: "0.1.18", updateAvailable: false }),
  ];
  const { u, calls } = make((path, method) => {
    if (method === "GET" && path === "/api/update" && !calls.includes("POST /api/update/start")) return json(200, base);
    if (method === "POST") return json(202, { ...base, state: "installing", target: "0.1.18" });
    return steps.shift() ?? json(200, base);
  });
  const original = u.info.bind(u);
  await u.check("a");
  const run = u.start("a");
  const timer = setInterval(() => seen.push(original("a")?.message ?? ""), 0);
  await run;
  clearInterval(timer);
  const messages = [...new Set(seen.filter(Boolean))];
  assert.ok(messages.includes("Updating… FSF will restart when agents are idle (2 working)."), messages.join(" | "));
  assert.ok(messages.includes("Reconnecting…"), messages.join(" | "));
  assert.equal(u.info("a")?.message, "Updated to 0.1.18");
  assert.equal(u.info("a")?.phase, "done");
  assert.ok(calls.includes("POST /api/update/start"));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(u.info("a"), null, "the confirmation clears and nothing newer is offered");
});

test("a refused start (a source checkout) shows the server's own words and keeps no button state stuck", async () => {
  const { u } = make((_p, method) => (method === "POST" ? json(409, { ...base, canUpdate: false, error: "This FSF runs from a source checkout. Update it there with `git pull`." }) : json(200, base)));
  await u.check("a");
  await u.start("a");
  assert.equal(u.info("a")?.phase, "failed");
  assert.match(u.info("a")?.message ?? "", /git pull/);
  await u.start("a");
  assert.equal(u.info("a")?.phase, "failed");
});

test("npm failing on the server is shown, not swallowed", async () => {
  const { u } = make((_p, method) =>
    method === "POST" ? json(202, { ...base, state: "installing", target: "0.1.18" }) : json(200, { ...base, state: "failed", error: "npm could not install FSF 0.1.18.\nEACCES" }),
  );
  await u.start("a");
  assert.equal(u.info("a")?.phase, "failed");
  assert.match(u.info("a")?.message ?? "", /EACCES/);
});

test("installed with nothing to restart it: says to restart FSF there", async () => {
  const { u } = make((_p, method) => (method === "POST" ? json(202, { ...base, state: "installing", target: "0.1.18" }) : json(200, { ...base, installedVersion: "0.1.18", state: "installed", target: "0.1.18", canRestart: false })));
  await u.start("a");
  assert.equal(u.info("a")?.phase, "installed");
  assert.match(u.info("a")?.message ?? "", /Restart FSF on that computer/);
});

test("a server that never comes back is reported after the wait", async () => {
  const { u } = make((_p, method) => (method === "POST" ? json(202, { ...base, state: "installing", target: "0.1.18" }) : new Error("ECONNREFUSED")));
  await u.start("a");
  assert.equal(u.info("a")?.phase, "failed");
  assert.match(u.info("a")?.message ?? "", /Couldn't reach the server/);
});

test("requests carry the server's own origin on POST and never follow redirects", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const get = requestOf(async (url, init) => (seen.push({ url: String(url), init: init ?? {} }), json(200, base)), "https://fsf.lan:3100/x?token=secret");
  await get("/api/update");
  await get("/api/update/start", { method: "POST" });
  assert.equal(seen[0]?.url, "https://fsf.lan:3100/api/update");
  assert.equal((seen[0]?.init.headers as Record<string, string>)["origin"], undefined);
  assert.equal((seen[1]?.init.headers as Record<string, string>)["origin"], "https://fsf.lan:3100");
  assert.equal(seen[1]?.init.redirect, "manual");
  assert.equal(infoFromStatus(base).available, "0.1.18");
});

const needs: ServerUpdateStatus = {
  ...base,
  state: "needs-you",
  target: "0.1.18",
  installedVersion: "0.1.18",
  customize: {
    from: "0.1.17",
    to: "0.1.18",
    status: "needs-you",
    changes: [
      { id: "c1", title: "Add a fourth line", status: "needs-you", reason: "It conflicts with FSF 0.1.18 in src/feature.txt.", agentId: "codex" },
      { id: "c2", title: "Fine", status: "applied" },
    ],
  },
};

test("an update that needs you lists only the changes that need you, with Customize's reason and agent", async () => {
  const { u } = make(() => json(200, needs));
  await u.check("a");
  const info = u.info("a");
  assert.equal(info?.phase, "needs-you");
  assert.deepEqual(info?.needsYou, {
    from: "0.1.17",
    to: "0.1.18",
    changes: [{ id: "c1", title: "Add a fourth line", reason: "It conflicts with FSF 0.1.18 in src/feature.txt.", agentId: "codex", model: null }],
  });
});

test("git checkouts show commits behind, and their refusal as a note", async () => {
  const behind = make(() => json(200, { ...base, latest: "abc1234", latestLabel: "3 new commits" }));
  await behind.u.check("a");
  assert.equal(behind.u.info("a")?.available, "3 new commits");
  const refused = make(() => json(200, { ...base, canUpdate: false, updateAvailable: false, message: "This FSF has uncommitted changes in a.txt. Commit or stash them there, then update." }));
  await refused.u.check("a");
  assert.match(refused.u.info("a")?.note ?? "", /uncommitted changes in a\.txt/);
  assert.equal(refused.u.info("a")?.available, null);
});

test("a retry sends the chosen agent and model to Customize's own route, then follows it", async () => {
  const seen: { path: string; body: unknown }[] = [];
  let retried = false;
  const probe = new ServerUpdates({
    followMs: 1,
    onChange: () => {},
    get: async (_id, path, init) => {
      if (init?.method === "POST") {
        seen.push({ path, body: init.body });
        retried = true;
        return json(202, { update: {} });
      }
      return json(200, retried ? { ...base, installedVersion: "0.1.18", state: "idle", target: "0.1.18" } : needs);
    },
  });
  await probe.check("a");
  const r = await probe.choose("a", { action: "retry", changeId: "c1", agentId: "claude", model: "opus" });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(seen, [{ path: "/api/customize/update/retry", body: { changeId: "c1", agentId: "claude", model: "opus" } }]);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(probe.info("a")?.phase, "done");
});

test("a rejected retry returns the server's own words and keeps the choices", async () => {
  const { u } = make((path, method) => (method === "POST" ? json(400, { error: 'FSF has no agent called "nope".' }) : json(200, needs)));
  await u.check("a");
  assert.deepEqual(await u.choose("a", { action: "retry", changeId: "c1", agentId: "nope" }), { ok: false, error: 'FSF has no agent called "nope".' });
  assert.equal(u.info("a")?.phase, "needs-you");
});

test("stay and skip use Customize's routes; stay with the previous version put back says so", async () => {
  const seen: string[] = [];
  const u = new ServerUpdates({
    followMs: 1,
    onChange: () => {},
    get: async (_id, path, init) => {
      if (init?.method === "POST") {
        seen.push(`${path} ${JSON.stringify(init.body ?? null)}`);
        return json(200, {});
      }
      return json(200, seen.length ? { ...base, state: "idle", outcome: { stayed: "0.1.17" }, target: "0.1.18" } : needs);
    },
  });
  await u.check("a");
  assert.deepEqual(await u.choose("a", { action: "stay" }), { ok: true });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(seen, ["/api/customize/update/stay null"]);
  assert.match(u.info("a")?.message ?? "", /Staying on 0\.17|Staying on 0\.1\.17/);
});

test("agents come from FSF's bootstrap list with the reason one isn't ready; models from /api/agents/:id/models", async () => {
  const paths: string[] = [];
  const u = new ServerUpdates({
    onChange: () => {},
    get: async (_id, path) => {
      paths.push(path);
      if (path === "/api/bootstrap")
        return json(200, {
          agents: [
            { id: "codex", name: "Codex", installed: true, signedIn: true },
            { id: "claude", name: "Claude Code", installed: true, signedIn: false },
            { id: "pi", name: "Pi", installed: false, signedIn: false },
            { id: "opencode", name: "OpenCode", installed: true, signedIn: false },
          ],
        });
      return json(200, { available: true, models: [{ id: "gpt-5", label: "GPT-5" }, { id: "x" }] });
    },
  });
  const a = await u.agents("a");
  assert.deepEqual(a.ok && a.agents.map((x) => [x.id, x.ready, x.reason]), [
    ["codex", true, null],
    ["claude", false, "Not signed in"],
    ["pi", false, "Not installed"],
    ["opencode", true, null],
  ]);
  const m = await u.models("a", "codex");
  assert.deepEqual(m.ok && m.models, [{ id: "gpt-5", label: "GPT-5" }, { id: "x", label: "x" }]);
  assert.ok(paths.includes("/api/agents/codex/models"));
  assert.deepEqual(agentReadiness({ id: "opencode", installed: true, signedIn: false }), { ready: true, reason: null });
});

const npxStatus: ServerUpdateStatus = {
  ...base,
  canUpdate: false,
  updateBy: "restart-npx",
  message: "This FSF runs through npx: it updates when it starts again with `npx @dezignerdrugz/first-steps-forward@latest` on its computer.",
  latest: "0.1.21",
  updateAvailable: true,
};

test("an npx FSF: on this computer it offers the update; elsewhere it says where to do it", () => {
  assert.deepEqual(infoFromStatus(npxStatus, true), { available: "0.1.21", note: null, phase: "idle", target: null, message: null, needsYou: null, npx: true });
  const remote = infoFromStatus(npxStatus, false);
  assert.equal(remote.available, null, "no button for a server on another computer");
  assert.equal(remote.note, `FSF 0.1.21 is available. ${npxStatus.message}`);
  assert.equal(infoFromStatus({ ...npxStatus, updateAvailable: false }, true).available, null);
});

test("an npx FSF here is updated by restarting it: Updated to X, the real error, or asked first while agents work", async () => {
  const u = new ServerUpdates({ followMs: 1, doneMs: 5, onChange: () => {}, isLocal: (id) => id === "local", get: async () => json(200, npxStatus) });
  await u.check("local");
  assert.equal(u.info("local")?.npx, true);
  const busy = await u.restartNpx("local", async () => ({ ok: false, working: 2, error: "2 agents are working." }));
  assert.deepEqual(busy, { ok: false, kind: "busy", working: 2, message: "2 agents are working." });
  assert.equal(u.info("local")?.phase, "idle", "nothing changed");
  const failed = await u.restartNpx("local", async () => ({ ok: false, error: "npx isn't on PATH." }));
  assert.equal(failed.ok, false);
  assert.equal(u.info("local")?.phase, "failed");
  assert.equal(u.info("local")?.message, "npx isn't on PATH.");
  await u.check("local");
  const stale = await u.restartNpx("local", async () => ({ ok: true, version: "0.1.20" }));
  assert.deepEqual(stale, { ok: true });
  assert.equal(u.info("local")?.message, "FSF restarted but is still on 0.1.20.");
  await u.check("local");
  assert.deepEqual(await u.restartNpx("local", async () => ({ ok: true, version: "0.1.21" })), { ok: true });
  assert.equal(u.info("local")?.message, "Updated to 0.1.21");
  u.dispose();
});

test("a check while 'Updated to X' shows (the page reloading after a restart) leaves it", async () => {
  const u = new ServerUpdates({ followMs: 1, doneMs: 60_000, onChange: () => {}, isLocal: () => true, get: async () => json(200, npxStatus) });
  await u.check("local");
  await u.restartNpx("local", async () => ({ ok: true, version: "0.1.21" }));
  await u.check("local", true);
  assert.equal(u.info("local")?.message, "Updated to 0.1.21");
  u.dispose();
});
