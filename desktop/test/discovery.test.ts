import assert from "node:assert/strict";
import test from "node:test";
import { Discovery, lanOrigins, LanRegistry } from "../main/discovery.ts";
import { FakeLan, type LanService } from "../main/lan.ts";
import type { DiscoveredServer } from "../shared/types.ts";
import type { ProbeResult } from "../main/probe.ts";

const svc = (over: Partial<LanService> = {}): LanService => ({
  key: "studio._ade._tcp.local",
  name: "studio",
  host: "studio.local",
  port: 3100,
  addresses: ["192.168.1.40"],
  ...over,
});
const ade = (name: string, version = "0.1.17"): ProbeResult => ({ kind: "ade", title: "", hello: { name, version, pairing: false, tls: false } });
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function setup(probe: (origin: string) => Promise<ProbeResult>, extra: Partial<ConstructorParameters<typeof Discovery>[0]> = {}) {
  const lan = new FakeLan();
  const logs: string[] = [];
  let changes = 0;
  const d = new Discovery({ lan, tailscale: async () => [], probe, onChange: () => changes++, log: (m) => logs.push(m), ...extra });
  return { lan, d, logs, changes: () => changes };
}

test("registry: stale entries drop after the stale window; a touch keeps them", () => {
  let now = 0;
  const r = new LanRegistry(() => now);
  r.upsert({ origin: "http://a:3100", name: "a", version: "1", display: "a:3100" });
  r.upsert({ origin: "http://b:3100", name: "b", version: "1", display: "b:3100" });
  now = 50_000;
  r.upsert({ origin: "http://b:3100", name: "b", version: "1", display: "b:3100" }); // re-confirmed
  now = 61_000;
  assert.equal(r.prune(60_000), true);
  assert.deepEqual(r.list().map((e) => e.name), ["b"]);
  now = 200_000;
  r.touchAll();
  assert.equal(r.prune(60_000), false);
});

test("origins: IPv4 first, global IPv6 bracketed, link-local skipped, host as the last resort", () => {
  assert.deepEqual(lanOrigins(svc({ addresses: ["fe80::1", "fd00::2", "192.168.1.40"] })), ["http://192.168.1.40:3100", "http://[fd00::2]:3100"]);
  assert.deepEqual(lanOrigins(svc({ addresses: [], host: "studio.local." })), ["http://studio.local:3100"]);
});

test("an mDNS hit is shown only once the hello confirms it", async () => {
  const { lan, d } = setup(async (origin) => (origin.includes("192.168.1.40") ? ade("Studio Mac") : { kind: "not-ade", status: 200, title: "Printer" }));
  d.start();
  lan.up(svc());
  lan.up(svc({ key: "printer", name: "printer", addresses: ["192.168.1.77"] }));
  await wait();
  assert.deepEqual(d.network, [{ origin: "http://192.168.1.40:3100", name: "Studio Mac", version: "0.1.17", display: "192.168.1.40:3100" }]);
  d.stop();
});

test("the next address is tried when the first doesn't answer; a withdrawn service disappears", async () => {
  const { lan, d, changes } = setup(async (origin) => (origin.includes("10.0.0.5") ? ade("nas") : { kind: "unreachable", reason: "timeout" }));
  d.start();
  lan.up(svc({ key: "nas", name: "nas", addresses: ["192.168.9.9", "10.0.0.5"] }));
  await wait();
  assert.deepEqual(d.network.map((s) => s.origin), ["http://10.0.0.5:3100"]);
  const before = changes();
  lan.down("nas");
  assert.deepEqual(d.network, []);
  assert.ok(changes() > before);
  d.stop();
});

test("a hit that failed its first probe is retried by the next scan", async () => {
  let up = false;
  const { lan, d } = setup(async () => (up ? ade("late") : { kind: "unreachable", reason: "timeout" }));
  d.start();
  lan.up(svc());
  await wait();
  assert.equal(d.network.length, 0);
  up = true;
  await d.scan();
  assert.deepEqual(d.network.map((s) => s.name), ["late"]);
  d.stop();
});

test("a server that stops answering drops after the stale window", async () => {
  let now = 0;
  let alive = true;
  const { lan, d } = setup(async () => (alive ? ade("studio") : { kind: "unreachable", reason: "timeout" }), { now: () => now, staleMs: 60_000 });
  d.start();
  lan.up(svc());
  await wait();
  assert.equal(d.network.length, 1);
  alive = false;
  now = 30_000;
  await d.scan();
  assert.equal(d.network.length, 1); // one missed probe isn't enough
  now = 70_000;
  await d.scan();
  assert.equal(d.network.length, 0);
  d.stop();
});

test("Tailscale results replace the group on each scan", async () => {
  let found: DiscoveredServer[] = [{ origin: "http://100.64.0.5:3100", name: "pi", version: "1", display: "100.64.0.5:3100" }];
  const { d } = setup(async () => ade("x"), { tailscale: async () => found });
  d.start();
  await d.scan();
  assert.deepEqual(d.tailscale.map((s) => s.name), ["pi"]);
  found = [];
  await d.scan();
  assert.deepEqual(d.tailscale, []);
  d.stop();
});

test("blocked multicast is logged once and nothing else happens", async () => {
  const { lan, d, logs } = setup(async () => ade("x"));
  d.start();
  lan.fail(new Error("addMembership EADDRNOTAVAIL"));
  lan.fail(new Error("again"));
  assert.equal(logs.length, 1);
  assert.match(logs[0] ?? "", /network discovery is unavailable/);
  assert.deepEqual(d.network, []);
  d.stop();
});

test("stop turns the browser off; start brings it back; nothing is scheduled while stopped", async () => {
  const { lan, d } = setup(async () => ade("x"), { rescanMs: 20 });
  assert.equal(lan.starts, 0);
  d.start();
  d.start(); // idempotent
  assert.equal(lan.starts, 1);
  d.stop();
  assert.equal(lan.stops, 1);
  assert.equal(d.running, false);
  d.start();
  assert.equal(lan.starts, 2);
  d.stop();
});
