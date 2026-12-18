import assert from "node:assert/strict";
import test from "node:test";
import { resolveBindHost } from "./bind-host.mjs";

test("binds loopback unless FSF_HOST is set", () => {
  assert.equal(resolveBindHost({}), "127.0.0.1");
  assert.equal(resolveBindHost({ FSF_HOST: "  " }), "127.0.0.1");
  assert.equal(resolveBindHost({ FSF_HOST: "localhost" }), "localhost");
});

test("a non-loopback FSF_HOST requires a non-empty FSF_TOKEN", () => {
  for (const FSF_HOST of ["0.0.0.0", "192.168.1.50", "::"]) {
    assert.throws(() => resolveBindHost({ FSF_HOST }), /without an access token/);
    assert.throws(() => resolveBindHost({ FSF_HOST, FSF_TOKEN: "  " }), /without an access token/);
    assert.equal(resolveBindHost({ FSF_HOST, FSF_TOKEN: "secret" }), FSF_HOST);
  }
});
