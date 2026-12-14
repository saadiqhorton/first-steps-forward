import assert from "node:assert/strict";
import test from "node:test";
import { dedupeDiscovered, monogramOf, parseHello, sameServer } from "../shared/discovery.ts";

test("hello: only an exact fsf:true body counts; fields are cleaned", () => {
  assert.deepEqual(parseHello({ fsf: true, name: "  studio\n mac ", version: "0.1.17", pairing: true, tls: false }), {
    name: "studio mac",
    version: "0.1.17",
    pairing: true,
    tls: false,
  });
  assert.deepEqual(parseHello({ fsf: true }), { name: "", version: "", pairing: false, tls: false });
  assert.equal(parseHello({ fsf: "true" }), null);
  assert.equal(parseHello({ ade: true }), null, "a peer built before the rename is not this product");
  assert.equal(parseHello({ ade: true, fsf: false }), null);
  assert.equal(parseHello({ name: "x" }), null);
  assert.equal(parseHello(null), null);
  assert.equal(parseHello("fsf"), null);
});

test("monogram: the hello name's first letter, never a digit", () => {
  assert.equal(monogramOf("studio-mac", "http://192.168.1.40:3100"), "S");
  assert.equal(monogramOf("1password-box", "http://192.168.1.40:3100"), "P"); // first letter, not "1"
  assert.equal(monogramOf("ålesund", "http://x:3100"), "Å");
});

test("monogram: an address-only server gets # and the last octet, not '1'", () => {
  assert.equal(monogramOf("127.0.0.1", "http://127.0.0.1:3100"), "#1");
  assert.equal(monogramOf("192.168.1.40", "http://192.168.1.40:3100"), "#40");
  assert.equal(monogramOf("", "http://10.0.0.255:3100"), "#255");
  assert.equal(monogramOf("100.101.102.7", "http://100.101.102.7:3100"), "#7");
  assert.equal(monogramOf("", "http://[fd7a:115c:a1e0::2b]:3100"), "#2b");
  for (const m of [monogramOf("127.0.0.1", "http://127.0.0.1:3100"), monogramOf("10.0.0.1", "http://10.0.0.1:3100")])
    assert.doesNotMatch(m, /^\d/);
});

test("monogram: a hostname-only server uses its first letter; digits-only falls back to #", () => {
  assert.equal(monogramOf("", "http://studio.lan:3100"), "S");
  assert.equal(monogramOf("localhost", "http://localhost:3100"), "L");
  assert.equal(monogramOf("", "https://7box.tail1234.ts.net"), "B");
  assert.equal(monogramOf("1234", "not a url"), "#");
});

test("same server: same origin, or same name and compatible version", () => {
  const a = { origin: "http://192.168.1.40:3100", name: "Studio", version: "0.1.17" };
  assert.equal(sameServer(a, { ...a }), true);
  assert.equal(sameServer(a, { origin: "http://100.64.0.5:3100", name: "studio", version: "0.1.17" }), true);
  assert.equal(sameServer(a, { origin: "http://100.64.0.5:3100", name: "studio", version: "0.1.18" }), false);
  assert.equal(sameServer(a, { origin: "http://100.64.0.5:3100", name: "studio" }), true); // version unknown
  assert.equal(sameServer(a, { origin: "http://100.64.0.5:3100", name: "other", version: "0.1.17" }), false);
  assert.equal(sameServer({ ...a, name: "" }, { origin: "http://x:1", name: "", version: "0.1.17" }), false);
});

test("dedupe: saved beats network beats Tailscale; this computer is dropped", () => {
  const saved = [{ origin: "http://192.168.1.40:3100", name: "studio", version: "0.1.17" }];
  const network = [
    { origin: "http://192.168.1.40:3100", name: "studio", version: "0.1.17" }, // saved
    { origin: "http://192.168.1.41:3100", name: "nas", version: "0.1.17" },
    { origin: "http://192.168.1.99:3100", name: "me", version: "0.1.17" }, // this computer
  ];
  const tailscale = [
    { origin: "http://100.64.0.5:3100", name: "studio", version: "0.1.17" }, // saved, other address
    { origin: "https://nas.tail1234.ts.net", name: "nas", version: "0.1.17" }, // already on the network
    { origin: "http://100.64.0.9:3100", name: "pi", version: "0.1.16" },
  ];
  const out = dedupeDiscovered({ saved, network, tailscale }, (o) => o === "http://192.168.1.99:3100");
  assert.deepEqual(out.network.map((s) => s.name), ["nas"]);
  assert.deepEqual(out.tailscale.map((s) => s.name), ["pi"]);
});

test("hello keeps the announced fingerprint only when it is a SHA-256 hex, and only as a hint", () => {
  const fp = "ab".repeat(32);
  assert.equal(parseHello({ fsf: true, name: "x", version: "1", pairing: true, tls: true, fingerprint: fp })?.fingerprint, fp);
  assert.equal(parseHello({ fsf: true, name: "x", version: "1", pairing: true, tls: true, fingerprint: "nope" })?.fingerprint, undefined);
  assert.equal("fingerprint" in (parseHello({ fsf: true, name: "x", version: "1" }) ?? {}), false);
});
