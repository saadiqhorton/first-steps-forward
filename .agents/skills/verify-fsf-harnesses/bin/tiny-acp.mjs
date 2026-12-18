#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
let version = "0.0.0";
try {
  version = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8")).version;
} catch {
  try {
    version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
  } catch {
    /* bundled without package.json */
  }
}
if (process.argv.includes("--version")) {
  process.stdout.write(`${version}\n`);
  process.exit(0);
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const delayMs = Number(process.env.TINY_ACP_DELAY_MS || 20_000);

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
  if (msg.method === "initialize") {
    return reply({
      protocolVersion: 1,
      agentCapabilities: { promptCapabilities: { image: false } },
      _meta: { steering: { supported: true } },
    });
  }
  if (msg.method === "authenticate") return reply({});
  if (msg.method === "session/new") return reply({ sessionId: "tiny-1" });
  if (msg.method === "session/prompt") {
    const sessionId = msg.params.sessionId;
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Considering" },
        },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "pong" },
        },
      },
    });
    return reply({ stopReason: "end_turn" });
  }
  if (msg.method === "_session/steering") return reply({ outcome: "injected" });
  if (msg.id !== undefined)
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
});
