import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const home = mkdtempSync(path.join(os.tmpdir(), "fsf-custom-acp-routes-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
test.after(() => rmSync(home, { recursive: true, force: true }));

const { customAcp } = await import("./routes/custom-acp.mjs");
const { createCustomAcpStore } = await import("./custom-acp.mjs");

function call(store, method, parts, payload, extra = {}) {
  const responses = [];
  const ctx = {
    req: {
      method,
      url: `/api/${parts.join("/")}`,
      headers: {},
      ...(payload === undefined
        ? {}
        : {
            [Symbol.asyncIterator]: async function* () {
              yield Buffer.from(JSON.stringify(payload));
            },
          }),
    },
    res: {},
    parts,
    DATA_DIR: extra.DATA_DIR,
    json: (_res, status, value) => {
      responses.push([status, value]);
      return true;
    },
    customAcp: store,
    agentStatus: extra.agentStatus,
    ...extra,
  };
  return customAcp(ctx).then((handled) => ({
    handled,
    status: responses[0]?.[0],
    body: responses[0]?.[1],
  }));
}

test("CRUD over /api/custom-acp never returns a secret and refreshes agent status", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fsf-custom-acp-routes-"));
  const everything = [];
  let statusCalls = 0;
  const store = createCustomAcpStore({
    dataDir: dir,
    now: () => 1,
    handshake: async () => ({ ok: true, protocolVersion: 1, agentName: "ok" }),
    adapters: {},
  });
  try {
    const empty = await call(store, "GET", ["custom-acp"]);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.agents, []);

    const added = await call(
      store,
      "POST",
      ["custom-acp"],
      {
        name: "Local ACP",
        command: process.execPath,
        args: ["-e", "0"],
        env: { TOKEN: "route-secret" },
      },
      { agentStatus: async () => void statusCalls++ },
    );
    everything.push(added);
    assert.equal(added.status, 201);
    const id = added.body.agent.id;
    assert.deepEqual(added.body.agent.env, [{ name: "TOKEN", set: true }]);
    assert.equal(statusCalls, 1);

    const listed = await call(store, "GET", ["custom-acp"]);
    everything.push(listed);
    assert.equal(listed.body.agents.length, 1);

    const patched = await call(
      store,
      "PATCH",
      ["custom-acp", id],
      { env: { TOKEN: "new-secret" } },
      { agentStatus: async () => void statusCalls++ },
    );
    everything.push(patched);
    assert.equal(patched.status, 200);
    assert.deepEqual(patched.body.agent.env, [{ name: "TOKEN", set: true }]);

    const missing = await call(store, "PATCH", ["custom-acp", "nope"], { name: "X" });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "not-found");

    const bad = await call(store, "POST", ["custom-acp"], { command: process.execPath });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "invalid");

    everything.push(await call(store, "GET", ["custom-acp"]));
    assert.equal(JSON.stringify(everything).includes("secret"), false);

    assert.deepEqual(
      (
        await call(store, "DELETE", ["custom-acp", id], undefined, {
          agentStatus: async () => void statusCalls++,
        })
      ).body,
      { ok: true },
    );
    assert.equal(statusCalls, 3);
    assert.equal((await call(store, "DELETE", ["custom-acp", id])).status, 404);
    assert.equal((await call(store, "GET", ["skills"])).handled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saving a custom ACP harness does not wait for the agent status refresh", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fsf-custom-acp-pending-status-"));
  const store = createCustomAcpStore({
    dataDir: dir,
    now: () => 1,
    handshake: async () => ({ ok: true, protocolVersion: 1, agentName: "ok" }),
    adapters: {},
  });
  try {
    const added = await call(
      store,
      "POST",
      ["custom-acp"],
      { name: "Local ACP", command: process.execPath, args: ["-e", "0"] },
      { agentStatus: () => new Promise(() => {}) },
    );
    assert.equal(added.status, 201);
    assert.equal(added.body.agent.name, "Local ACP");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
