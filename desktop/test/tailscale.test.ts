import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mapLimit } from "../main/pool.ts";
import { parseTailscaleStatus, peerOrigins, resolveTailscaleCli, scanTailscale } from "../main/tailscale.ts";
import { startFixture } from "./fixtures/ade-fixture.ts";
import { statusJson } from "./fixtures/tailscale-status.ts";

const peers = [
  { host: "studio", dns: "studio.tail1234.ts.net.", ips: ["100.64.0.5", "fd7a:115c:a1e0::5"], online: true },
  { host: "old-laptop", dns: "old-laptop.tail1234.ts.net.", ips: ["100.64.0.6"], online: false },
  { host: "pixel", dns: "pixel.tail1234.ts.net.", ips: ["100.64.0.7"], online: true, os: "android" },
];

test("status: only a Running backend counts; online peers only; Self and trailing dots handled", () => {
  const got = parseTailscaleStatus(statusJson({ peers }));
  assert.deepEqual(got, [
    { host: "studio", dnsName: "studio.tail1234.ts.net", ip: "100.64.0.5" },
    { host: "pixel", dnsName: "pixel.tail1234.ts.net", ip: "100.64.0.7" },
  ]);
  for (const state of ["Stopped", "NeedsLogin", "Starting", "NoState"]) assert.equal(parseTailscaleStatus(statusJson({ state, peers })), null);
  assert.deepEqual(parseTailscaleStatus(statusJson()), []);
  assert.equal(parseTailscaleStatus(null), null);
  assert.equal(parseTailscaleStatus("nope"), null);
  assert.deepEqual(parseTailscaleStatus({ BackendState: "Running", Peer: { a: null, b: { Online: true, TailscaleIPs: [] } } }), []);
});

test("peer origins: the https name first, then the tailnet address on ADE's port (IPv6 bracketed)", () => {
  assert.deepEqual(peerOrigins({ host: "s", dnsName: "s.t.ts.net", ip: "100.64.0.5" }, 3100), ["https://s.t.ts.net", "http://100.64.0.5:3100"]);
  assert.deepEqual(peerOrigins({ host: "s", dnsName: "", ip: "fd7a::5" }, 3100), ["http://[fd7a::5]:3100"]);
});

function bin(root: string, ...files: string[]) {
  const dir = path.join(root, "p");
  mkdirSync(dir, { recursive: true });
  for (const f of files) {
    writeFileSync(path.join(dir, f), "#!/bin/sh\n");
    chmodSync(path.join(dir, f), 0o755);
  }
  return dir;
}

test("CLI: PATH first, then the fixed install paths per platform", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ts-"));
  try {
    const dir = bin(root, "tailscale");
    const onPath = resolveTailscaleCli({ env: { PATH: dir }, platform: "linux", exists: () => true });
    assert.equal(onPath, path.join(dir, "tailscale"));
    const asked: string[] = [];
    const exists = (f: string) => (asked.push(f), f === "/Applications/Tailscale.app/Contents/MacOS/Tailscale");
    assert.equal(resolveTailscaleCli({ env: { PATH: "" }, platform: "darwin", exists }), "/Applications/Tailscale.app/Contents/MacOS/Tailscale");
    assert.equal(resolveTailscaleCli({ env: { PATH: "" }, platform: "darwin", exists: (f) => f === "/usr/local/bin/tailscale" }), "/usr/local/bin/tailscale");
    assert.equal(
      resolveTailscaleCli({ env: { PATH: "" }, platform: "win32", exists: (f) => f === "C:\\Program Files\\Tailscale\\tailscale.exe" }),
      "C:\\Program Files\\Tailscale\\tailscale.exe",
    );
    assert.equal(resolveTailscaleCli({ env: { PATH: "" }, platform: "linux", exists: () => false }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI on Windows: PATH is searched with PATHEXT", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ts-"));
  try {
    const dir = bin(root, "tailscale.exe");
    const found = resolveTailscaleCli({ env: { Path: dir, PATHEXT: ".COM;.EXE;.BAT" }, platform: "win32", exists: () => false });
    assert.equal(found?.toLowerCase(), path.join(dir, "tailscale.exe").toLowerCase());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scan: confirmed peers only; a stopped, missing or broken Tailscale is an empty list", async () => {
  const studio = await startFixture({ name: "studio", hello: { name: "studio", version: "0.1.17" } });
  const pixel = await startFixture({ title: "Plex" }); // answers, isn't ADE
  try {
    const one = (host: string, online = true) =>
      statusJson({ peers: [{ host, dns: `${host}.invalid.`, ips: ["127.0.0.1"], online }, { host: "gone", dns: "gone.invalid.", ips: ["127.0.0.1"], online: false }] });
    const probePort = (port: number) => async (origin: string, o?: { timeoutMs?: number }) => {
      // Fixtures listen on ephemeral ports; point the tailnet address at the right one.
      const { probeAde } = await import("../main/probe.ts");
      return probeAde(origin.replace(":3100", `:${port}`), o);
    };
    const found = await scanTailscale({ cli: "tailscale", run: async () => one("studio"), probe: probePort(studio.port), port: 3100 });
    assert.deepEqual(found, [{ origin: "http://127.0.0.1:3100", name: "studio", version: "0.1.17", display: "127.0.0.1:3100" }]);
    const none = await scanTailscale({ cli: "tailscale", run: async () => one("pixel"), probe: probePort(pixel.port), port: 3100 });
    assert.deepEqual(none, []);
    assert.deepEqual(await scanTailscale({ cli: null }), []);
    assert.deepEqual(await scanTailscale({ cli: "tailscale", run: async () => statusJson({ state: "Stopped", peers: [] }) }), []);
    assert.deepEqual(await scanTailscale({ cli: "tailscale", run: async () => Promise.reject(new Error("ENOENT")) }), []);
  } finally {
    await studio.close();
    await pixel.close();
  }
});

test("scan: a peer's https name wins over its tailnet address; probes are capped at 16 at a time", async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ host: `n${i}`, dns: `n${i}.t.ts.net.`, ips: [`100.64.0.${i + 1}`], online: true }));
  let inFlight = 0;
  let peak = 0;
  const probe = async (origin: string) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
    return { kind: "ade" as const, title: "", hello: { name: origin, version: "1", pairing: false, tls: false } };
  };
  const found = await scanTailscale({ cli: "tailscale", run: async () => statusJson({ peers: many }), probe });
  assert.equal(found.length, 12);
  assert.ok(found.every((s) => s.origin.startsWith("https://")));
  assert.ok(peak <= 16 && peak > 1, `peak ${peak}`);
});

test("mapLimit keeps order and never exceeds the limit", async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3, 9, 8], 3, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, n));
    inFlight--;
    return n * 2;
  });
  assert.deepEqual(out, [10, 2, 8, 4, 6, 18, 16]);
  assert.equal(peak, 3);
  assert.deepEqual(await mapLimit([], 4, async () => 1), []);
});
