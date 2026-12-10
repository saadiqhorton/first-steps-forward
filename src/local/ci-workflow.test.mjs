// The GitHub Actions suite must stay the same commands AGENTS.md requires before "done".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONTRACT = [
  "npm run typecheck",
  "npm run lint",
  "npm run build",
  "npm run token-audit",
  "npm test",
  "npm run desktop:check",
];

test("ci.yml and AGENTS.md both list the full local contract", () => {
  const workflow = readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  const agents = readFileSync(path.join(root, "AGENTS.md"), "utf8");
  for (const command of CONTRACT) {
    assert.match(workflow, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(agents, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /branches:\s*\[main\]/);
  assert.match(workflow, /contents:\s*read/);
  assert.match(workflow, /cancel-in-progress:\s*true/);
  // Default Actions workspace is too long for Chromium's 107-byte socket.
  assert.match(workflow, /REPO: \/home\/runner\/s/);
  assert.match(workflow, /Move checkout to a short path/);
});
