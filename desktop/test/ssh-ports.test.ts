import assert from "node:assert/strict";
import test from "node:test";
import {
  LOCAL_PORT_MAX,
  LOCAL_PORT_MIN,
  NoFreeLocalPortError,
  pickLocalPort,
  type LocalPortProbe,
} from "../main/ssh/ports.ts";

/** A probe where `held` ports are taken by something else and `ours` by our own tunnel. Records every port asked about. */
function fakeProbe(held: number[] = [], ours: number[] = []) {
  const taken = new Set([...held, ...ours]);
  const owned = new Set(ours);
  const asked: number[] = [];
  const probe: LocalPortProbe = {
    isFree: (port) => {
      asked.push(port);
      return !taken.has(port);
    },
    isOwnTunnel: (port) => owned.has(port),
  };
  return { probe, asked };
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test("the range is 3200 to 3399 inclusive", () => {
  assert.equal(LOCAL_PORT_MIN, 3200);
  assert.equal(LOCAL_PORT_MAX, 3399);
});

test("saved port that is free is reused and not flagged as changed", () => {
  const { probe } = fakeProbe();
  assert.deepEqual(pickLocalPort(3250, probe), { port: 3250, changed: false });
});

test("saved port held by our own tunnel is reused and not flagged as changed", () => {
  const { probe } = fakeProbe([], [3250]);
  assert.deepEqual(pickLocalPort(3250, probe), { port: 3250, changed: false });
});

test("saved port held by something else gets a new free port and is flagged as changed", () => {
  const { probe } = fakeProbe([3250]);
  assert.deepEqual(pickLocalPort(3250, probe), { port: 3200, changed: true });
});

test("the new port skips held ports and takes the first free one in the range", () => {
  const { probe } = fakeProbe([3250, 3200, 3201, 3202]);
  assert.deepEqual(pickLocalPort(3250, probe), { port: 3203, changed: true });
});

test("a held saved port is never forwarded onto even when our tunnel holds another port", () => {
  const { probe } = fakeProbe([3250], [3251]);
  const choice = pickLocalPort(3250, probe);
  assert.notEqual(choice.port, 3250);
  assert.equal(choice.port, 3200);
  assert.equal(choice.changed, true);
});

test("no saved port picks the first free port and reports it as changed so it can be saved", () => {
  const { probe } = fakeProbe();
  assert.deepEqual(pickLocalPort(undefined, probe), { port: 3200, changed: true });
  assert.deepEqual(pickLocalPort(null, probe), { port: 3200, changed: true });
});

test("every port in the range held throws NoFreeLocalPortError", () => {
  const { probe } = fakeProbe(range(LOCAL_PORT_MIN, LOCAL_PORT_MAX));
  assert.throws(() => pickLocalPort(3250, probe), NoFreeLocalPortError);
  assert.throws(() => pickLocalPort(undefined, probe), (error: unknown) => {
    assert.ok(error instanceof NoFreeLocalPortError);
    assert.equal(error.code, "no-free-local-port");
    return true;
  });
});

test("the last port in the range is still chosen when it is the only free one", () => {
  const { probe } = fakeProbe(range(LOCAL_PORT_MIN, LOCAL_PORT_MAX - 1));
  assert.deepEqual(pickLocalPort(3250, probe), { port: LOCAL_PORT_MAX, changed: true });
});

test("3100 is never returned, even when it is the saved port and nothing holds it", () => {
  const { probe, asked } = fakeProbe();
  const choice = pickLocalPort(3100, probe);
  assert.notEqual(choice.port, 3100);
  assert.equal(choice.port, 3200);
  assert.equal(choice.changed, true);
  assert.ok(!asked.includes(3100), "3100 is not even probed");
});

test("a saved port outside the range is not reused", () => {
  for (const saved of [0, 3100, 3400, 65535, -1, 3250.5, Number.NaN]) {
    const { probe } = fakeProbe();
    assert.deepEqual(pickLocalPort(saved, probe), { port: 3200, changed: true }, `saved ${saved}`);
  }
});

test("the chosen port is always inside 3200 to 3399 across many saved values and held sets", () => {
  // Deterministic pseudo-random held sets, so a failure can be reproduced.
  let seed = 7;
  const next = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  const savedValues: (number | null | undefined)[] = [undefined, null, 0, 3099, 3100, 3101, 3199, 3200, 3300, 3399, 3400, 65535];
  for (let round = 0; round < 200; round++) {
    const held = range(LOCAL_PORT_MIN, LOCAL_PORT_MAX).filter(() => next() % 4 !== 0);
    const ours = held.filter(() => next() % 5 === 0);
    const saved = savedValues[round % savedValues.length];
    const { probe } = fakeProbe(held, ours);
    try {
      const { port } = pickLocalPort(saved, probe);
      assert.ok(port >= LOCAL_PORT_MIN && port <= LOCAL_PORT_MAX, `port ${port} is out of range`);
      assert.notEqual(port, 3100);
      assert.ok(!held.includes(port) || ours.includes(port), `port ${port} is held by something else`);
    } catch (error) {
      assert.ok(error instanceof NoFreeLocalPortError, "only the typed error is allowed when nothing is free");
      assert.equal(held.length, LOCAL_PORT_MAX - LOCAL_PORT_MIN + 1);
    }
  }
});
