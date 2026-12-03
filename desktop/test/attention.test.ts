import assert from "node:assert/strict";
import test from "node:test";
import { countAttention, fetchAttention } from "../main/attention.ts";
import { deadPort, startFixture } from "./fixtures/ade-fixture.ts";

test("counts sessions waiting on an approval, and only those", () => {
  assert.equal(
    countAttention({
      sessions: [
        { id: "a", status: "working" },
        { id: "b", pendingPermissions: [{ id: "p" }] },
        { id: "c", pendingPermissions: [] },
        { id: "d", pendingDevCommand: { id: "x", command: "npm run dev" } },
        { id: "e", pendingPermissions: [{ id: "p1" }, { id: "p2" }] },
        null,
      ],
    }),
    3,
  );
});

test("anything unexpected counts as nothing", () => {
  for (const body of [null, "x", {}, { sessions: "none" }, { authRequired: true }, []]) assert.equal(countAttention(body), 0);
});

test("fetch: reads /api/bootstrap, and a 401, 404 or dead server is 0", async () => {
  const fx = await startFixture({ pending: 2 });
  const locked = await startFixture({ auth: true, pending: 2 });
  try {
    assert.equal(await fetchAttention(fx.origin, fetch), 2);
    fx.setPending(0);
    assert.equal(await fetchAttention(fx.origin, fetch), 0);
    assert.equal(await fetchAttention(locked.origin, fetch), 0); // signed out
    assert.equal(await fetchAttention(`http://127.0.0.1:${await deadPort()}`, fetch), 0);
  } finally {
    await fx.close();
    await locked.close();
  }
});
