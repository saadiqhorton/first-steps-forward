// Isolated install/update detection: a CLI on the npm global bin is installed
// even when `--version` fails, and that bin is prepended from `npm bin -g`.
// HOME/USERPROFILE are remapped so nothing touches the real ~/.ade.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgentStatus } from "./agent-status.mjs";

const skip = process.platform === "win32" ? "the fake CLIs are POSIX shell shims" : false;

test("a CLI on the npm global bin is installed even when --version fails", { skip }, async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ade-install-status-"));
  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    PATH: process.env.PATH,
  };
  t.after(() => {
    process.env.HOME = prev.HOME;
    process.env.USERPROFILE = prev.USERPROFILE;
    process.env.PATH = prev.PATH;
    rmSync(home, { recursive: true, force: true });
  });
  const dataDir = path.join(home, ".ade");
  mkdirSync(dataDir, { mode: 0o700 });
  const pathDir = path.join(home, "path");
  const npmPrefix = path.join(home, "npm-prefix");
  const npmRoot = path.join(npmPrefix, "lib", "node_modules");
  const npmBin = path.join(npmPrefix, "bin");
  mkdirSync(pathDir);
  mkdirSync(npmRoot, { recursive: true });
  mkdirSync(npmBin, { recursive: true });

  process.env.HOME = home;
  process.env.USERPROFILE = home;
  // Do not inherit the operator PATH: a real claude/codex/opencode on nvm
  // would make those rows look installed.
  process.env.PATH = `${pathDir}${path.delimiter}/usr/bin${path.delimiter}/bin`;

  writeFileSync(
    path.join(pathDir, "npm"),
    `#!/bin/sh
case "$1" in
  root) echo "${npmRoot}";;
  bin) echo "${npmBin}";;
  view) echo "9.9.9";;
  *) echo "npm $*";;
esac
`,
  );
  chmodSync(path.join(pathDir, "npm"), 0o755);

  writeFileSync(
    path.join(npmBin, "pi"),
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "refuses to print a version" >&2
  exit 1
fi
echo '{"status":"error"}'
exit 0
`,
  );
  chmodSync(path.join(npmBin, "pi"), 0o755);

  const state = { agents: [] };
  const status = createAgentStatus({
    state,
    dataDir,
    emit: () => {},
  });
  const agents = await status.agentStatus();
  const pi = agents.find((agent) => agent.id === "pi");
  const missing = agents.filter((agent) => agent.id !== "pi");
  assert.equal(pi?.installed, true, "on PATH after npm bin -g is prepended");
  assert.equal(pi?.version, undefined, "--version failure is not treated as missing");
  assert.equal(pi?.installMethod === "missing", false);
  for (const agent of missing) {
    assert.equal(agent.installed, false, `${agent.id} must stay missing`);
    assert.equal(agent.installMethod, "missing");
  }
});
