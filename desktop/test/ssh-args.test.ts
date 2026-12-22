import assert from "node:assert/strict";
import test from "node:test";
import { parseConnect, sshDisplay, tunnelArgs, validatePort, validateTarget } from "../main/ssh/args.ts";

const INJECTIONS = ["-oProxyCommand=x", "-oProxyCommand=touch /tmp/x", "a b", "box;rm -rf ~", "box&&id", "-p", "-", "box$(id)", "box`id`", "box\nid"];

test("validateTarget accepts user@host, host and ~/.ssh/config aliases", () => {
  assert.deepEqual(validateTarget("me@box"), { ok: true, target: "me@box" });
  assert.deepEqual(validateTarget("box.lan"), { ok: true, target: "box.lan" });
  assert.deepEqual(validateTarget("studio_1-2"), { ok: true, target: "studio_1-2" });
});

test("validateTarget refuses option injection, spaces, shell metacharacters and a leading dash", () => {
  for (const text of INJECTIONS) assert.equal(validateTarget(text).ok, false, JSON.stringify(text));
  assert.equal(validateTarget("").ok, false);
  assert.equal(validateTarget("@box").ok, false);
  assert.equal(validateTarget("me@").ok, false);
  assert.equal(validateTarget("a@b@c").ok, false);
});

test("ports are integers from 1 to 65535", () => {
  assert.equal(validatePort(22), 22);
  assert.equal(validatePort("2222"), 2222);
  for (const bad of [0, 65536, -1, 1.5, "22x", "", NaN]) assert.equal(validatePort(bad), null, String(bad));
});

test("parseConnect: user@host and user@host:port go to ssh; the port is kept for -p", () => {
  assert.deepEqual(parseConnect("me@box"), { ok: true, kind: "ssh", endpoint: { target: "me@box" } });
  assert.deepEqual(parseConnect("me@box:22"), { ok: true, kind: "ssh", endpoint: { target: "me@box", port: 22 } });
  assert.deepEqual(parseConnect("me@box:2222"), { ok: true, kind: "ssh", endpoint: { target: "me@box", port: 2222 } });
  assert.deepEqual(parseConnect("  me@box  "), { ok: true, kind: "ssh", endpoint: { target: "me@box" } });
});

test("parseConnect: a bare name is FSF's direct address (http://<name>:3100) unless it is a ~/.ssh/config Host name", () => {
  // Changed 2026-12-20: a bare name used to go to ssh. Now only a Host name the person has in ~/.ssh/config does.
  assert.deepEqual(parseConnect("studio-mac"), { ok: true, kind: "direct" });
  assert.deepEqual(parseConnect("studio-mac", ["other-box"]), { ok: true, kind: "direct" });
  assert.deepEqual(parseConnect("studio-mac", ["studio-mac"]), { ok: true, kind: "ssh", endpoint: { target: "studio-mac", useSshConfig: true } });
  assert.deepEqual(parseConnect("STUDIO-MAC", ["studio-mac"]), { ok: true, kind: "ssh", endpoint: { target: "studio-mac", useSshConfig: true } });
  assert.deepEqual(parseConnect("studio-mac", ["Studio-Mac"]), { ok: true, kind: "ssh", endpoint: { target: "Studio-Mac", useSshConfig: true } });
  assert.deepEqual(parseConnect("me@studio-mac", ["studio-mac"]), { ok: true, kind: "ssh", endpoint: { target: "me@studio-mac", useSshConfig: true } });
  assert.deepEqual(parseConnect("me@studio-mac:2222", ["studio-mac"]), { ok: true, kind: "ssh", endpoint: { target: "me@studio-mac", port: 2222 } });
  // A Host name that is not a valid target is refused, never sent to ssh.
  assert.equal(parseConnect("box;id", ["box;id"]).ok, false);
});

test("sshDisplay shows the ssh port only when it is not 22", () => {
  assert.equal(sshDisplay("me@box"), "me@box");
  assert.equal(sshDisplay("me@box", 22), "me@box");
  assert.equal(sshDisplay("me@box", 2222), "me@box:2222");
});

test("parseConnect: http(s), localhost, IPs, host:port and IPv6 stay on the direct path", () => {
  for (const text of ["http://box:3100", "https://box.ts.net", "localhost", "localhost:3100", "192.168.1.40", "127.0.0.1", "studio-mac:3100", "fe80::1", "[::1]:3100", "[fe80::1]", "box.lan", "studio-mac"]) {
    assert.deepEqual(parseConnect(text), { ok: true, kind: "direct" }, text);
  }
});

test("parseConnect refuses a bad port, IPv6 over ssh, and anything that is not a valid host", () => {
  for (const text of ["me@box:0", "me@box:99999", "me@box:", "me@box:abc", "me@[::1]:22", "me@fe80::1"]) {
    assert.equal(parseConnect(text).ok, false, text);
  }
  for (const text of INJECTIONS) assert.equal(parseConnect(text).ok, false, JSON.stringify(text));
  assert.equal(parseConnect("").ok, false);
});

test("tunnelArgs: forward only, loopback bind, -- before the target, no StrictHostKeyChecking", () => {
  const args = tunnelArgs({ target: "me@box", localPort: 3200, remotePort: 3100 });
  assert.equal(args[args.indexOf("-N") + 1], "-L");
  assert.equal(args.at(-1), "me@box");
  assert.equal(args.at(-2), "--");
  assert.ok(args.includes("127.0.0.1:3200:127.0.0.1:3100"));
  assert.ok(args.includes("-N"));
  for (const option of ["ExitOnForwardFailure=yes", "ServerAliveInterval=15", "ServerAliveCountMax=3", "ConnectTimeout=10", "BatchMode=yes"]) {
    assert.ok(args.includes(option), option);
  }
  assert.ok(!args.some((a) => /StrictHostKeyChecking/i.test(a)), "never lower host-key checking");
});

test("tunnelArgs puts -p before -- and the target right after --", () => {
  const tunnel = tunnelArgs({ target: "me@box", port: 2222, localPort: 3200, remotePort: 3100 });
  assert.equal(tunnel[tunnel.indexOf("-p") + 1], "2222");
  assert.ok(tunnel.indexOf("-p") < tunnel.indexOf("--"));
  assert.equal(tunnel[tunnel.indexOf("--") + 1], "me@box");
});

test("a bad target is refused before any argv is built, and a bad port too", () => {
  for (const text of INJECTIONS) {
    assert.throws(() => tunnelArgs({ target: text, localPort: 3200, remotePort: 3100 }));
  }
  assert.throws(() => tunnelArgs({ target: "me@box", localPort: 0, remotePort: 3100 }));
  assert.throws(() => tunnelArgs({ target: "me@box", port: 0, localPort: 3200, remotePort: 3100 }));
});

test("a leading-dash target is never placed where ssh would read it as an option", () => {
  // Even a target that passed validation could not start with a dash; the one that did is refused.
  assert.throws(() => tunnelArgs({ target: "-oProxyCommand", localPort: 3200, remotePort: 3100 }));
  assert.equal(validateTarget("-oProxyCommand").ok, false);
});
