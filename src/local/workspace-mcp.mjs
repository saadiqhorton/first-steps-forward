#!/usr/bin/env node
// stdio MCP server entry for ADE's workspace tools (the `ade_workspace` server).
// Spawned by Claude (ACP), Codex and OpenCode with ADE_WORKSPACE_TOOL_URL,
// ADE_WORKSPACE_TOOL_TOKEN and ADE_WORKSPACE_THREAD_ID in the environment; every
// call is authorized by that one-turn host capability. Tool definitions live in
// workspace-tools.mjs, which ADE also imports.
import { createInterface } from "node:readline";
import { TOOLS } from "./workspace-tools.mjs";

const reply = (id, result, error) =>
  process.stdout.write(
    JSON.stringify(
      error
        ? { jsonrpc: "2.0", id, error: { code: -32000, message: String(error) } }
        : { jsonrpc: "2.0", id, result },
    ) + "\n",
  );

async function callTool(name, args) {
  const response = await fetch(process.env.ADE_WORKSPACE_TOOL_URL ?? "", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.ADE_WORKSPACE_TOOL_TOKEN}`,
    },
    body: JSON.stringify({ threadId: process.env.ADE_WORKSPACE_THREAD_ID, name, arguments: args }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Workspace action failed.");
  return data;
}

async function handle(msg) {
  if (msg.method === "initialize")
    return reply(msg.id, {
      protocolVersion: msg.params?.protocolVersion ?? "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "ade-workspace", version: "1" },
    });
  if (msg.method === "notifications/initialized") return;
  if (msg.method === "tools/list")
    return reply(msg.id, {
      tools: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    });
  if (msg.method === "tools/call") {
    const data = await callTool(msg.params?.name, msg.params?.arguments ?? {});
    return reply(msg.id, {
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: data,
    });
  }
  if (msg.id !== undefined) return reply(msg.id, {});
}

async function main() {
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      reply(null, null, "Parse error");
      continue;
    }
    // Requests are answered as they finish; tool calls may run concurrently.
    handle(msg).catch((error) => {
      if (msg.id !== undefined) reply(msg.id, null, error?.message ?? error);
    });
  }
}

// Always an entry point, never imported. No argv[1]-vs-import.meta.url check: on
// Windows `file://${argv[1]}` never equals import.meta.url (backslashes, no third
// slash), so the server exited at once and Claude reported "ade_workspace failed
// to start". Symlinks and junctions break that check the same way.
await main();
