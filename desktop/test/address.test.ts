import assert from "node:assert/strict";
import test from "node:test";
import { isLoopbackHost, isWebUrl, parseAddress, sameOrigin } from "../shared/address.ts";

const ok = (raw: string, port?: number) => {
  const r = parseAddress(raw, port);
  assert.equal(r.ok, true, `${raw}: ${JSON.stringify(r)}`);
  return r as Extract<typeof r, { ok: true }>;
};

test("a bare IP or host gets http and ADE's port", () => {
  assert.equal(ok("192.168.1.40").origin, "http://192.168.1.40:3100");
  assert.equal(ok("  studio-mac ").origin, "http://studio-mac:3100");
  assert.equal(ok("studio-mac").display, "studio-mac:3100");
  assert.equal(ok("studio-mac").name, "studio-mac");
  assert.equal(ok("192.168.1.40").name, "192.168.1.40");
});

test("the default port can be swapped (tests never use 3100)", () => {
  assert.equal(ok("127.0.0.1", 4567).origin, "http://127.0.0.1:4567");
});

test("host:port is kept", () => {
  assert.equal(ok("studio-mac:4000").origin, "http://studio-mac:4000");
  assert.equal(ok("localhost:3100").hostname, "localhost");
});

test("full http and https URLs keep their own (or default) port", () => {
  assert.equal(ok("http://box").origin, "http://box");
  assert.equal(ok("https://box.tail1234.ts.net").origin, "https://box.tail1234.ts.net");
  assert.equal(ok("https://box.tail1234.ts.net").display, "https://box.tail1234.ts.net");
  assert.equal(ok("https://box.tail1234.ts.net").name, "box");
  assert.equal(ok("HTTPS://Box:8443/").origin, "https://box:8443");
});

test("a sign-in link keeps its token for the first load only", () => {
  const r = ok("http://192.168.1.40:3100/?token=abc123");
  assert.equal(r.origin, "http://192.168.1.40:3100");
  assert.equal(r.loadUrl, "http://192.168.1.40:3100/?token=abc123");
  assert.equal(r.hasToken, true);
  assert.ok(!r.origin.includes("abc123"));
  assert.equal(ok("192.168.1.40/?token=x").loadUrl, "http://192.168.1.40:3100/?token=x");
});

test("IPv6 literals", () => {
  assert.equal(ok("[::1]:3100").origin, "http://[::1]:3100");
  assert.equal(ok("fe80::1").origin, "http://[fe80::1]:3100");
  assert.equal(isLoopbackHost(ok("[::1]:9").hostname), true);
});

test("rejects empty, spaces, other schemes and credentials", () => {
  for (const raw of ["", "   ", "a b", "ftp://x", "file:///etc/passwd", "javascript://x", "http://u:p@host"]) {
    const r = parseAddress(raw);
    assert.equal(r.ok, false, raw);
  }
  const empty = parseAddress("");
  assert.equal(empty.ok === false && empty.error, "Type an address, like `192.168.1.40` or `studio-mac:3100`.");
});

test("loopback, origin and web-url helpers", () => {
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("192.168.1.2"), false);
  assert.equal(sameOrigin("http://a:1/x?y", "http://a:1"), true);
  assert.equal(sameOrigin("http://a:2/x", "http://a:1"), false);
  assert.equal(sameOrigin("https://a:1/", "http://a:1"), false);
  // Opaque origins: URL.origin is "null" for all of these, which must never count as a match.
  const shell = "ade-shell://app/index.html";
  assert.equal(sameOrigin(shell, "ade-shell://app"), true);
  assert.equal(sameOrigin("ade-shell://app/x/y?z", shell), true);
  assert.equal(sameOrigin("ade-shell://evil/index.html", shell), false);
  assert.equal(sameOrigin("file:///etc/passwd", shell), false);
  assert.equal(sameOrigin("data:text/html,hi", shell), false);
  assert.equal(sameOrigin("file:///a", "file:///a"), false);
  assert.equal(sameOrigin("data:text/html,x", "data:text/html,x"), false);
  assert.equal(sameOrigin("http://app/", shell), false);
  assert.equal(sameOrigin(shell, "http://app"), false);
  assert.equal(sameOrigin("http://127.0.0.1:5173/", "http://127.0.0.1:5173/index.html"), true);
  assert.equal(isWebUrl("https://x"), true);
  assert.equal(isWebUrl("file:///x"), false);
  assert.equal(isWebUrl("mailto:a@b"), false);
});
