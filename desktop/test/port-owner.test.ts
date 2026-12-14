// Stopping an old FSF by its pid: the listener lookups for each platform, parsed from fixture
// output, and the rule that only FSF is ever stopped. Nothing here runs a real command.
import assert from "node:assert/strict";
import test from "node:test";
import {
  findPortOwners,
  isFsfCommand,
  parseLsof,
  parseNetstat,
  parsePowerShell,
  parseSs,
  splitWindowsCommandLine,
  stopPortOwner,
  type Run,
} from "../main/port-owner.ts";

const SS = `LISTEN 0      511        127.0.0.1:3100       0.0.0.0:*    users:(("node",pid=4242,fd=21))
LISTEN 0      4096       127.0.0.1:31000      0.0.0.0:*    users:(("other",pid=7,fd=3))
LISTEN 0      511            [::1]:3100          [::]:*    users:(("node",pid=4242,fd=22))
LISTEN 0      128          0.0.0.0:22         0.0.0.0:*
`;

const NETSTAT = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1052
  TCP    127.0.0.1:3100         0.0.0.0:0              LISTENING       9120
  TCP    127.0.0.1:3100         127.0.0.1:51234        ESTABLISHED     9120
  TCP    127.0.0.1:51234        127.0.0.1:3100         ESTABLISHED     13800
  TCP    127.0.0.1:31000        0.0.0.0:0              ABHÖREN         77
  TCP    [::1]:3100             [::]:0                 LISTENING       9120
  UDP    0.0.0.0:3100           *:*                                    555
`;

const WIN_FSF = `"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@dezignerdrugz\\first-steps-forward\\bin\\fsf.mjs" --port 3100`;

test("ss: the pids listening on exactly this port", () => {
  assert.deepEqual(parseSs(SS, 3100), [4242]);
  assert.deepEqual(parseSs(SS, 31000), [7]);
  assert.deepEqual(parseSs(SS, 22), [], "another user's listener shows no pid");
  assert.deepEqual(parseSs("", 3100), []);
});

test("lsof -Fp: one p line per process", () => {
  assert.deepEqual(parseLsof("p4242\nf21\np4242\np99\n"), [4242, 99]);
  assert.deepEqual(parseLsof(""), []);
});

test("netstat -ano: listeners only (any language), not connections or UDP", () => {
  assert.deepEqual(parseNetstat(NETSTAT, 3100), [9120]);
  assert.deepEqual(parseNetstat(NETSTAT, 31000), [77], "a translated state still counts");
  assert.deepEqual(parseNetstat(NETSTAT, 51234), []);
});

test("PowerShell JSON: one object or an array, deduplicated", () => {
  assert.deepEqual(parsePowerShell(JSON.stringify({ pid: 9120, commandLine: WIN_FSF })), [{ pid: 9120, commandLine: WIN_FSF }]);
  assert.deepEqual(
    parsePowerShell(JSON.stringify([{ pid: 9120, commandLine: WIN_FSF }, { pid: 9120, commandLine: WIN_FSF }, { pid: 5, commandLine: null }])),
    [{ pid: 9120, commandLine: WIN_FSF }, { pid: 5, commandLine: null }],
  );
  assert.deepEqual(parsePowerShell(""), []);
});

test("Windows command lines split like the C runtime", () => {
  assert.deepEqual(splitWindowsCommandLine(WIN_FSF), [
    "C:\\Program Files\\nodejs\\node.exe",
    "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@dezignerdrugz\\first-steps-forward\\bin\\fsf.mjs",
    "--port",
    "3100",
  ]);
  assert.deepEqual(splitWindowsCommandLine(`node.exe "a \\"b\\"" c\\d ""`), ["node.exe", 'a "b"', "c\\d", ""]);
});

test("FSF is node running FSF's start script, bin or package; nothing else", () => {
  const yes = [
    ["node", "/home/me/first-steps-forward/scripts/start-local.mjs"],
    ["/usr/bin/node", "/usr/lib/node_modules/@dezignerdrugz/first-steps-forward/bin/fsf.mjs", "--port", "3100"],
    ["node", "/home/me/.npm-global/bin/fsf", "--port", "3100"],
    ["node", "/home/me/.npm/_npx/abc/node_modules/.bin/fsf", "--port", "3100"],
    ["node", "--enable-source-maps", "/home/me/.ade/self/builds/abc/bin/fsf.mjs", "--port", "3100"],
    splitWindowsCommandLine(WIN_FSF),
    ["C:\\nodejs\\node.exe", "C:\\nodejs\\node_modules\\npm\\bin\\npx-cli.js", "-y", "@dezignerdrugz/first-steps-forward@latest", "--port", "3100"],
    ["/usr/bin/nodejs", "/opt/fsf/scripts/start-local.mjs"],
  ];
  for (const argv of yes) assert.equal(isFsfCommand(argv), true, argv.join(" "));
  const no = [
    ["node", "/home/me/app/node_modules/.bin/vite", "dev", "--port", "3100"],
    ["python3", "-m", "http.server", "3100"],
    ["node", "/home/me/server.mjs"],
    ["/usr/bin/bash", "/home/me/scripts/start-local.mjs"],
    ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "some-other-package"],
    ["node", "-e", "require('http').createServer().listen(3100)"],
    ["C:\\Windows\\System32\\svchost.exe", "-k", "netsvcs"],
    [],
  ];
  for (const argv of no) assert.equal(isFsfCommand(argv), false, argv.join(" "));
});

/** A fake `run`: answers by command name and records every call. */
function fakeRun(answers: Record<string, { code: number | null; stdout?: string; stderr?: string }>) {
  const calls: string[][] = [];
  const run: Run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    const a = answers[cmd] ?? { code: 1 };
    return { code: a.code, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  return { run, calls };
}

/** A process table: kill marks it gone (or not, for `stubborn` signals). */
function fakeProcess(stubborn: string[] = []) {
  let alive = true;
  const signals: string[] = [];
  return {
    signals,
    alive: () => alive,
    kill: (_pid: number, signal: NodeJS.Signals) => {
      signals.push(signal);
      if (!stubborn.includes(signal)) alive = false;
    },
  };
}

test("Linux: ss finds FSF, its /proc cmdline says so, SIGTERM stops it", async () => {
  const { run, calls } = fakeRun({ ss: { code: 0, stdout: SS } });
  const p = fakeProcess();
  const r = await stopPortOwner(3100, {
    platform: "linux",
    run,
    readCmdline: (pid) => (pid === 4242 ? "node\0/usr/lib/node_modules/@dezignerdrugz/first-steps-forward/bin/fsf.mjs\0--port\x003100\0" : null),
    ...p,
    pollMs: 1,
  });
  assert.deepEqual(r, { ok: true, pid: 4242 });
  assert.deepEqual(p.signals, ["SIGTERM"]);
  assert.deepEqual(calls, [["ss", "-ltnpH"]]);
});

test("Linux: lsof when ss can't help; SIGKILL after the grace period", async () => {
  const { run, calls } = fakeRun({ ss: { code: 127 }, lsof: { code: 0, stdout: "p4242\n" } });
  const p = fakeProcess(["SIGTERM"]);
  const r = await stopPortOwner(3100, { platform: "linux", run, readCmdline: () => "node\0/x/scripts/start-local.mjs\0", ...p, graceMs: 20, pollMs: 1 });
  assert.deepEqual(r, { ok: true, pid: 4242 });
  assert.deepEqual(p.signals, ["SIGTERM", "SIGKILL"]);
  assert.deepEqual(calls[1], ["lsof", "-nP", "-iTCP:3100", "-sTCP:LISTEN", "-Fp"]);
});

test("a process that isn't FSF is left alone and named", async () => {
  const { run } = fakeRun({ ss: { code: 0, stdout: SS } });
  const p = fakeProcess();
  const r = await stopPortOwner(3100, { platform: "linux", run, readCmdline: () => "node\0/home/me/app/node_modules/.bin/vite\0dev\0", ...p });
  assert.equal(r.ok, false);
  assert.match((r as { message: string }).message, /Port 3100 is used by `node \/home\/me\/app\/node_modules\/\.bin\/vite dev` \(process 4242\), which isn't FSF, so FSF Desktop left it alone/);
  assert.deepEqual(p.signals, [], "nothing was signalled");
});

test("nothing found, or a command line that can't be read: no signal, an honest message", async () => {
  const p = fakeProcess();
  const none = await stopPortOwner(3100, { platform: "linux", run: fakeRun({ ss: { code: 0, stdout: "" }, lsof: { code: 1 } }).run, ...p });
  assert.match((none as { message: string }).message, /Couldn't find the process listening on port 3100/);
  const unreadable = await stopPortOwner(3100, { platform: "linux", run: fakeRun({ ss: { code: 0, stdout: SS }, ps: { code: 1 } }).run, readCmdline: () => null, ...p });
  assert.match((unreadable as { message: string }).message, /Couldn't read the command line of process 4242/);
  assert.deepEqual(p.signals, []);
});

test("macOS: lsof, then ps for the command line", async () => {
  const { run, calls } = fakeRun({ lsof: { code: 0, stdout: "p321\n" }, ps: { code: 0, stdout: "/opt/homebrew/bin/node /opt/homebrew/lib/node_modules/@dezignerdrugz/first-steps-forward/bin/fsf.mjs --port 3100\n" } });
  const p = fakeProcess();
  const r = await stopPortOwner(3100, { platform: "darwin", run, ...p, pollMs: 1 });
  assert.deepEqual(r, { ok: true, pid: 321 });
  assert.deepEqual(calls.map((c) => c[0]), ["lsof", "ps"], "no ss on macOS");
  assert.deepEqual(calls[1], ["ps", "-ww", "-o", "command=", "-p", "321"]);
});

test("Windows: PowerShell finds FSF; taskkill /T, then /F when it doesn't stop", async () => {
  const { run, calls } = fakeRun({ "powershell.exe": { code: 0, stdout: JSON.stringify({ pid: 9120, commandLine: WIN_FSF }) }, taskkill: { code: 0 } });
  let alive = true;
  const r = await stopPortOwner(3100, {
    platform: "win32",
    run: async (cmd, args, t) => {
      const out = await run(cmd, args, t);
      if (cmd === "taskkill" && args.includes("/F")) alive = false;
      return out;
    },
    alive: () => alive,
    graceMs: 20,
    pollMs: 1,
  });
  assert.deepEqual(r, { ok: true, pid: 9120 });
  const ps = calls[0]!;
  assert.equal(ps[0], "powershell.exe");
  assert.deepEqual(ps.slice(1, 4), ["-NoProfile", "-NonInteractive", "-Command"]);
  assert.match(ps[4]!, /Get-NetTCPConnection -LocalPort 3100 -State Listen/);
  assert.match(ps[4]!, /Get-CimInstance Win32_Process/);
  assert.deepEqual(calls.slice(1), [
    ["taskkill", "/pid", "9120", "/T"],
    ["taskkill", "/pid", "9120", "/T", "/F"],
  ]);
});

test("Windows: netstat when PowerShell fails, PowerShell only for the command line", async () => {
  const calls: string[][] = [];
  const run: Run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "powershell.exe" && args.at(-1)!.includes("Get-NetTCPConnection")) return { code: 1, stdout: "", stderr: "Get-NetTCPConnection is not recognized" };
    if (cmd === "netstat") return { code: 0, stdout: NETSTAT, stderr: "" };
    if (cmd === "powershell.exe") return { code: 0, stdout: `"C:\\Program Files\\Python\\python.exe" -m http.server 3100\r\n`, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const owners = await findPortOwners(3100, { platform: "win32", run });
  assert.ok(!("error" in owners));
  assert.equal(owners[0]!.pid, 9120);
  assert.match(calls[2]!.at(-1)!, /ProcessId=9120/);
  const r = await stopPortOwner(3100, { platform: "win32", run, alive: () => true });
  assert.equal(r.ok, false, "python is not FSF");
  assert.ok(!calls.some((c) => c[0] === "taskkill"));
});

test("an invalid port never reaches a command", async () => {
  const { run, calls } = fakeRun({});
  const r = await findPortOwners(Number.NaN, { platform: "linux", run });
  assert.ok("error" in r);
  assert.deepEqual(calls, []);
});
