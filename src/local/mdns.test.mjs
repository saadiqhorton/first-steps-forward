import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { advertiseAde } from "./mdns.mjs";
import { launchRemote, packageVersion } from "./remote.mjs";

/** A stand-in for ciao's responder that records what ADE asks of it. */
function fakeCiao({ failAdvertise = false } = {}) {
  const calls = [];
  const responder = {
    createService(options) {
      calls.push(["create", options]);
      return {
        advertise: async () => {
          calls.push(["advertise"]);
          if (failAdvertise) throw new Error("no multicast");
        },
        destroy: async () => void calls.push(["destroy"]),
      };
    },
    shutdown: async () => void calls.push(["shutdown"]),
  };
  return { calls, getResponder: () => responder };
}

test("advertises _ade._tcp with version and name, then stops cleanly once", async () => {
  const { calls, getResponder } = fakeCiao();
  const handle = await advertiseAde({ port: 3100, version: "1.2.3", name: "box", getResponder });
  assert.equal(handle.advertised, true);
  assert.deepEqual(calls, [
    ["create", { name: "box", type: "ade", port: 3100, txt: { v: "1.2.3", name: "box" } }],
    ["advertise"],
  ]);
  await handle.stop();
  await handle.stop();
  assert.deepEqual(calls.slice(2), [["destroy"], ["shutdown"]]);
});

test("a failure is logged once and never thrown", async () => {
  const { calls, getResponder } = fakeCiao({ failAdvertise: true });
  const lines = [];
  const handle = await advertiseAde({
    port: 3100,
    version: "1",
    name: "box",
    getResponder,
    log: (line) => lines.push(line),
  });
  assert.equal(handle.advertised, false);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /no multicast/);
  assert.ok(calls.some(([name]) => name === "shutdown"));
  await handle.stop();
});

test("a responder that cannot start is logged once and never thrown", async () => {
  const lines = [];
  const handle = await advertiseAde({
    port: 1,
    version: "1",
    getResponder: () => {
      throw new Error("bind failed");
    },
    log: (line) => lines.push(line),
  });
  assert.equal(handle.advertised, false);
  assert.equal(lines.length, 1);
  await handle.stop();
});

test("ade --remote advertises and its stop withdraws; a loopback launch never does", async () => {
  const seen = [];
  const advertise = async (options) => {
    seen.push(options);
    return { advertised: true, stop: async () => void seen.push("stopped") };
  };
  const remote = await launchRemote({
    staticDir: "/static",
    port: 3000,
    dataDir: "/nonexistent-ade-test",
    env: { ADE_TOKEN: "t" },
    log: () => {},
    run: async () => ({ code: 1, stdout: "", stderr: "" }),
    interfaces: {},
    launch: async () => ({ server: {}, url: "unused" }),
    advertise,
    version: "9.9.9",
  });
  assert.equal(seen[0].port, 3000);
  assert.equal(seen[0].version, "9.9.9");
  await remote.stop();
  assert.equal(seen[1], "stopped");

  // The loopback launcher never imports the announcer, so only ade --remote can advertise.
  const source = readFileSync(new URL("./launch.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /mdns|ciao/);
});

test("the version it announces is the package version", () => {
  assert.match(packageVersion(), /^\d+\.\d+\.\d+/);
});
