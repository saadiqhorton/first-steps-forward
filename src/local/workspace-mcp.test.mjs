import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { workspaceMcpScript } from "./adapters/computer-tools.mjs";

/** Start the MCP server at `script`, send `messages`, and collect `count` replies. */
async function talk(script, env, messages, count) {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const replies = [];
  let buffer = "";
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out; got ${JSON.stringify(replies)}`)),
      10_000,
    );
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf("\n")) >= 0) {
        replies.push(JSON.parse(buffer.slice(0, at)));
        buffer = buffer.slice(at + 1);
      }
      if (replies.length >= count) {
        clearTimeout(timer);
        resolve(replies);
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (replies.length < count)
        reject(new Error(`server exited (${code}) after ${replies.length} replies`));
    });
  });
  for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  try {
    return await done;
  } finally {
    child.kill();
  }
}

const handshake = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
];

// Regression: the server used to start only when `file://${argv[1]}` equalled
// import.meta.url. On Windows that is never true, so Claude reported
// `MCP server "ade_workspace" failed to start` on every turn. A symlinked launch
// path breaks the same comparison on any OS.
test("ade_workspace answers the MCP handshake when launched through another path", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ade-workspace-mcp-"));
  try {
    const linked = path.join(dir, "linked");
    await symlink(path.dirname(workspaceMcpScript()), linked, "junction");
    const script = path.join(linked, path.basename(workspaceMcpScript()));
    const [init, list] = await talk(
      script,
      { ADE_WORKSPACE_TOOL_URL: "http://127.0.0.1:9/unused" },
      handshake,
      2,
    );
    assert.equal(init.id, 1);
    assert.equal(init.result.serverInfo.name, "ade-workspace");
    assert.equal(list.id, 2);
    assert.ok(list.result.tools.some((tool) => tool.name === "workspace_list_projects"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ade_workspace forwards tool calls with the turn's capability", async () => {
  let seen;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen = { auth: req.headers.authorization, body: JSON.parse(body) };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ projects: [] }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
    const [, , call] = await talk(
      workspaceMcpScript(),
      {
        ADE_WORKSPACE_TOOL_URL: `http://127.0.0.1:${port}/api/workspace/assistant/tool-call`,
        ADE_WORKSPACE_TOOL_TOKEN: "turn-token",
        ADE_WORKSPACE_THREAD_ID: "thread-1",
      },
      [
        ...handshake,
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "workspace_list_projects", arguments: {} },
        },
      ],
      3,
    );
    assert.deepEqual(call.result.structuredContent, { projects: [] });
    assert.equal(seen.auth, "Bearer turn-token");
    assert.deepEqual(seen.body, {
      threadId: "thread-1",
      name: "workspace_list_projects",
      arguments: {},
    });
  } finally {
    server.close();
  }
});
