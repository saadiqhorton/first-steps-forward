import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureTestTmp } from "../../scripts/run-tests.mjs";
import { parseUnit, renderUnit, runServiceCommand, systemdWord, unitPath } from "./service-cli.mjs";

// Nothing here may bind or probe 3100: every test passes an explicit port, and the probe goes to a
// server this file starts on an ephemeral port. systemctl is always a fake on PATH, never the real one.
const bin = fileURLToPath(new URL("../../bin/fsf.mjs", import.meta.url));
const ENTRY = bin;
const UNIT = "fsf.service";

const dirs = [];
const servers = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  for (const server of servers) {
    if (!server.listening) continue;
    server.closeAllConnections();
    server.close();
  }
});

/** A sandbox under this repo's gitignored test-tmp/: a HOME, a bin folder with the fake, and a log. */
function sandbox() {
  const dir = mkdtempSync(path.join(ensureTestTmp(), "fsf-service-"));
  dirs.push(dir);
  const home = path.join(dir, "home");
  const fakeBin = path.join(dir, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(fakeBin, { recursive: true });
  const log = path.join(dir, "systemctl.log");
  writeFileSync(
    path.join(fakeBin, "systemctl"),
    [
      "#!/bin/sh",
      'printf \'%s\\n\' "$*" >> "$FAKE_SYSTEMCTL_LOG"',
      'case "$*" in',
      '  "--user show-environment")',
      '    if [ -n "$FAKE_NO_BUS" ]; then echo "Failed to connect to bus: No medium found" >&2; exit 1; fi',
      "    exit 0 ;;",
      '  "--user is-active fsf.service")',
      '    echo "${FAKE_ACTIVE:-inactive}"',
      '    [ "${FAKE_ACTIVE:-inactive}" = active ] && exit 0',
      "    exit 3 ;;",
      "  *) exit 0 ;;",
      "esac",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return { dir, home, bin: fakeBin, log };
}

const argvLog = (log) =>
  existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];

/** Runs the real `fsf` command asynchronously, so a fake FSF in this process can answer it. */
const runCli = (args, env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });

const cliEnv = (sb, extra = {}) => ({
  HOME: sb.home,
  PATH: sb.bin,
  FAKE_SYSTEMCTL_LOG: sb.log,
  ...extra,
});

/** A fake FSF answering /api/hello like the real one, on an ephemeral loopback port. */
function fakeFsf(version = "9.9.9-test") {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === "/api/hello") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ fsf: true, version }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    servers.push(server);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

/** A port with nothing listening on it: a server that was started and closed again. */
async function closedPort() {
  const server = await fakeFsf();
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("renderUnit writes the fixed fields with an absolute ExecStart and on-failure restarts", () => {
  const text = renderUnit({
    node: "/opt/node/bin/node",
    entry: "/srv/fsf/bin/fsf.mjs",
    port: 39200,
    home: "/home/ann",
    pathEnv: "/usr/bin:/bin",
  });
  const lines = text.split("\n");
  assert.ok(lines.includes("ExecStart=/opt/node/bin/node /srv/fsf/bin/fsf.mjs --port 39200"));
  assert.ok(lines.includes("Restart=on-failure"));
  assert.ok(lines.includes("RestartSec=3"));
  assert.ok(!text.includes("Restart=always"));
  assert.ok(lines.includes("Environment=PATH=/usr/bin:/bin"));
  assert.ok(lines.includes("Environment=HOME=/home/ann"));
  assert.ok(lines.includes("WorkingDirectory=/home/ann"));
  assert.ok(lines.includes("WantedBy=default.target"));
  const known =
    /^(\[.*\]|Description=|Type=|ExecStart=|WorkingDirectory=|Environment=|Restart=|RestartSec=|WantedBy=|$)/;
  for (const line of lines) assert.match(line, known, `unexpected unit line: ${line}`);
});

test("renderUnit refuses relative paths and control characters, and quotes special characters", () => {
  const base = { node: "/n/node", entry: "/e/fsf.mjs", port: 39201, home: "/h", pathEnv: "/bin" };
  assert.throws(() => renderUnit({ ...base, node: "node" }), /must be absolute/);
  assert.throws(
    () => renderUnit({ ...base, pathEnv: "/bin\nExecStart=/evil" }),
    /control character/,
  );
  const odd = renderUnit({
    ...base,
    node: "/opt/my node/bin/node",
    home: '/home/a b/%h$"x',
  });
  assert.ok(odd.includes('ExecStart="/opt/my node/bin/node" /e/fsf.mjs --port 39201'));
  assert.ok(odd.includes('WorkingDirectory="/home/a b/%%h$$\\"x"'));
  assert.equal(systemdWord("/plain/path"), "/plain/path");
  assert.deepEqual(parseUnit(odd), {
    node: "/opt/my node/bin/node",
    entry: "/e/fsf.mjs",
    port: 39201,
  });
});

test("install runs the systemctl argv as arrays, never a shell, and writes only under HOME", async () => {
  const sb = sandbox();
  const calls = [];
  const logs = [];
  const run = async (command, args, opts = {}) => {
    calls.push({ command, args, opts });
    const stdout = args.includes("is-active") ? "inactive\n" : "";
    return { code: args.includes("is-active") ? 3 : 0, stdout, stderr: "" };
  };
  const code = await runServiceCommand("install", {
    port: "39202",
    env: { HOME: sb.home, PATH: sb.bin },
    home: sb.home,
    entry: ENTRY,
    execPath: process.execPath,
    run,
    log: (line) => logs.push(line),
    error: (line) => logs.push(line),
  });
  assert.equal(code, 0, logs.join("\n"));
  assert.deepEqual(
    calls.map((c) => [c.command, ...c.args]),
    [
      ["systemctl", "--user", "show-environment"],
      ["systemctl", "--user", "is-active", UNIT],
      ["systemctl", "--user", "daemon-reload"],
      ["systemctl", "--user", "enable", "--now", UNIT],
    ],
  );
  for (const call of calls) {
    assert.ok(Array.isArray(call.args));
    assert.ok(!("shell" in call.opts), "no shell option may be set");
  }
  const file = unitPath(sb.home);
  assert.equal(file, path.join(sb.home, ".config", "systemd", "user", UNIT));
  assert.ok(existsSync(file));
  assert.deepEqual(readdirSync(sb.dir).sort(), ["bin", "home"]);
  assert.match(logs.join("\n"), /switch Node/);
  assert.match(logs.join("\n"), /loginctl enable-linger /);
});

test("an active unit is restarted after enable, so a reinstall takes effect", async () => {
  const sb = sandbox();
  const calls = [];
  const run = async (command, args) => {
    calls.push(args.join(" "));
    return args.includes("is-active")
      ? { code: 0, stdout: "active\n", stderr: "" }
      : { code: 0, stdout: "", stderr: "" };
  };
  const code = await runServiceCommand("install", {
    port: "39203",
    env: { HOME: sb.home, PATH: sb.bin },
    home: sb.home,
    entry: ENTRY,
    execPath: process.execPath,
    run,
    log() {},
    error() {},
  });
  assert.equal(code, 0);
  assert.equal(calls.at(-1), `--user restart ${UNIT}`);
});

test("install warns when the FSF it would run lives in npx's cache", async () => {
  const sb = sandbox();
  const npxEntry = path.join(sb.dir, "_npx", "abc123", "bin", "fsf.mjs");
  mkdirSync(path.dirname(npxEntry), { recursive: true });
  writeFileSync(npxEntry, "");
  const out = [];
  const code = await runServiceCommand("install", {
    port: "39204",
    env: { HOME: sb.home, PATH: sb.bin },
    home: sb.home,
    entry: npxEntry,
    execPath: process.execPath,
    run: async () => ({ code: 0, stdout: "inactive", stderr: "" }),
    log: (line) => out.push(line),
    error: (line) => out.push(line),
  });
  assert.equal(code, 0);
  assert.match(out.join("\n"), /npm install -g/);
});

test("install through the real CLI writes the unit with the fixed fields and the captured PATH", async () => {
  const sb = sandbox();
  const res = await runCli(["service", "install", "--port", "39205"], cliEnv(sb));
  assert.equal(res.status, 0, res.stderr + res.stdout);
  const text = readFileSync(unitPath(sb.home), "utf8");
  assert.ok(text.includes(`ExecStart=${process.execPath} ${ENTRY} --port 39205`), text);
  assert.ok(text.includes("Restart=on-failure"));
  assert.ok(text.includes("RestartSec=3"));
  assert.ok(text.includes(`Environment=PATH=${sb.bin}`));
  assert.ok(text.includes(`Environment=HOME=${sb.home}`));
  assert.deepEqual(argvLog(sb.log), [
    "--user show-environment",
    "--user is-active fsf.service",
    "--user daemon-reload",
    "--user enable --now fsf.service",
  ]);
  assert.match(res.stdout, /loginctl enable-linger /);
  assert.deepEqual(readdirSync(sb.dir).sort(), ["bin", "home", "systemctl.log"]);
});

test("uninstall removes only the unit file", async () => {
  const sb = sandbox();
  const file = unitPath(sb.home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    renderUnit({
      node: process.execPath,
      entry: ENTRY,
      port: 39206,
      home: sb.home,
      pathEnv: sb.bin,
    }),
  );
  const sibling = path.join(path.dirname(file), "other.service");
  writeFileSync(sibling, "[Unit]\n");
  const keep = path.join(sb.home, ".config", "other-app", "config.json");
  mkdirSync(path.dirname(keep), { recursive: true });
  writeFileSync(keep, "{}");
  const notes = path.join(sb.home, "notes.txt");
  writeFileSync(notes, "keep me");

  const res = await runCli(["service", "uninstall"], cliEnv(sb));
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.equal(existsSync(file), false);
  assert.equal(readFileSync(sibling, "utf8"), "[Unit]\n");
  assert.equal(readFileSync(keep, "utf8"), "{}");
  assert.equal(readFileSync(notes, "utf8"), "keep me");
  assert.deepEqual(argvLog(sb.log), [
    "--user show-environment",
    "--user stop fsf.service",
    "--user disable fsf.service",
    "--user daemon-reload",
  ]);
});

test("uninstall with no unit file succeeds and removes nothing", async () => {
  const sb = sandbox();
  const res = await runCli(["service", "uninstall"], cliEnv(sb));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /nothing to remove/);
});

test("status reports the unit, systemd's state and whether FSF answers on the port", async () => {
  const sb = sandbox();
  const server = await fakeFsf("9.9.9-test");
  const port = server.address().port;
  const file = unitPath(sb.home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    renderUnit({ node: process.execPath, entry: ENTRY, port, home: sb.home, pathEnv: sb.bin }),
  );

  const active = await runCli(["service", "status"], cliEnv(sb, { FAKE_ACTIVE: "active" }));
  assert.equal(active.status, 0, active.stderr);
  assert.match(active.stdout, /Unit file: .* \(installed\)/);
  assert.match(active.stdout, /systemd: active/);
  assert.match(active.stdout, new RegExp(`Port ${port}: answers as FSF, version 9\\.9\\.9-test`));
  assert.match(active.stdout, /switch Node/);

  const inactive = await runCli(["service", "status"], cliEnv(sb, { FAKE_ACTIVE: "inactive" }));
  assert.equal(inactive.status, 0, inactive.stderr);
  assert.match(inactive.stdout, /systemd: inactive/);
  const deadPort = await closedPort();
  writeFileSync(
    file,
    renderUnit({
      node: process.execPath,
      entry: ENTRY,
      port: deadPort,
      home: sb.home,
      pathEnv: sb.bin,
    }),
  );
  const down = await runCli(["service", "status"], cliEnv(sb, { FAKE_ACTIVE: "inactive" }));
  assert.match(down.stdout, new RegExp(`Port ${deadPort}: nothing answers as FSF`));
});

test("status with no unit file says so, and checks only the port it was given", async () => {
  const sb = sandbox();
  const port = await closedPort();
  const res = await runCli(["service", "status", "--port", String(port)], cliEnv(sb));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Unit file: .* \(not installed\)/);
  assert.match(res.stdout, /systemd: inactive/);
  assert.match(res.stdout, new RegExp(`Port ${port}: nothing answers as FSF`));
});

test("without systemctl, every action exits non-zero with the message and writes nothing", async () => {
  for (const action of ["install", "uninstall", "status"]) {
    const sb = sandbox();
    const emptyPath = path.join(sb.dir, "empty-bin");
    mkdirSync(emptyPath);
    const res = await runCli(["service", action, "--port", "39207"], {
      HOME: sb.home,
      PATH: emptyPath,
    });
    assert.notEqual(res.status, 0, action);
    assert.match(res.stderr, /systemctl is not on PATH/, action);
    assert.equal(existsSync(unitPath(sb.home)), false, action);
  }
});

test("a systemd user manager that refuses the bus also exits non-zero, with its real message", async () => {
  const sb = sandbox();
  const res = await runCli(
    ["service", "install", "--port", "39208"],
    cliEnv(sb, { FAKE_NO_BUS: "1" }),
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Failed to connect to bus: No medium found/);
  assert.equal(existsSync(unitPath(sb.home)), false);
});

test("the command surface: usage names service, bad subcommands are refused, --host is not allowed", async () => {
  const help = await runCli(["--help"], { PATH: process.env.PATH ?? "" });
  assert.equal(help.status, 0);
  assert.ok(help.stdout.includes("fsf service install|uninstall|status"), help.stdout);
  const bad = await runCli(["service", "restart"], { PATH: process.env.PATH ?? "" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /fsf service install/);
  const host = await runCli(["service", "status", "--host", "0.0.0.0"], {
    PATH: process.env.PATH ?? "",
  });
  assert.equal(host.status, 1);
  assert.match(host.stderr, /do not apply/);
});
