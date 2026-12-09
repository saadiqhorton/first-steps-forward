import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-custom-acp-status-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
test.after(() => rmSync(home, { recursive: true, force: true }));

const { defineCustomAcpAgent } = await import("./custom-acp.mjs");
const { adapters } = await import("./adapters/index.mjs");
const { createAgentStatus } = await import("./agent-status.mjs");

test("custom ACP harnesses are ready from PATH without --version", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ade-custom-acp-status-"));
  const binDir = path.join(dir, "bin");
  mkdirSync(binDir);
  const bin = path.join(binDir, "myacp");
  writeFileSync(bin, "#!/bin/sh\necho probed >&2\nexit 2\n");
  chmodSync(bin, 0o755);
  const saved = { ...adapters };
  for (const id of Object.keys(adapters)) delete adapters[id];
  adapters["custom-status"] = defineCustomAcpAgent({
    id: "custom-status",
    name: "Status",
    command: bin,
    args: [],
    createdAt: 1,
    updatedAt: 1,
  });
  try {
    const state = { agents: [] };
    const status = createAgentStatus({ state, dataDir: dir, emit: () => {} });
    const rows = await status.agentStatus();
    const row = rows.find((item) => item.id === "custom-status");
    assert.equal(row.installed, true);
    assert.equal(row.signedIn, true);
    assert.equal(row.custom, true);
    assert.equal(row.installMethod, "other");
    assert.equal(row.version, undefined);
    assert.equal(row.updateAvailable, undefined);
  } finally {
    for (const id of Object.keys(adapters)) delete adapters[id];
    Object.assign(adapters, saved);
    rmSync(dir, { recursive: true, force: true });
  }
});
