import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TLA_SHA256,
  TLA_URL,
  TLA_VERSION,
  prefixCounterexampleError,
  toolPaths,
} from "../../scripts/check-self-update-handoff.mjs";
import {
  COVERED,
  PINNED,
  checkPins,
  extractFunction,
  hashNormalized,
  normalizeSource,
  pinDriftMessage,
  pinKey,
} from "../../models/self-update-handoff/coverage.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("self-update handoff check pins TLA+ 1.7.4 by URL and SHA-256 and scratches under test-tmp", () => {
  assert.equal(TLA_VERSION, "v1.7.4");
  assert.equal(
    TLA_URL,
    "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar",
  );
  assert.equal(TLA_SHA256, "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88");
  const { jar, tmp, meta } = toolPaths(REPO);
  assert.equal(path.basename(path.dirname(tmp)), "test-tmp");
  assert.equal(path.basename(tmp), "self-update-handoff");
  assert.match(jar, /tla2tools-v1\.7\.4\.jar$/);
  assert.ok(meta.startsWith(tmp));
  const script = readFileSync(path.join(REPO, "scripts", "check-self-update-handoff.mjs"), "utf8");
  assert.match(script, /spawn\(bin, args/);
  assert.match(script, /child\.kill\("SIGKILL"\)/);
  assert.match(script, /AbortSignal\.timeout/);
  assert.doesNotMatch(script, /from ["'][^"']*ade-local/);
  assert.doesNotMatch(script, /from ["'][^"']*spawn\.mjs/);
  assert.doesNotMatch(script, /\bos\.tmpdir\(/);
  assert.doesNotMatch(script, /["']\/tmp["']/);
});

test("normalizeSource strips comments and whitespace but keeps string interiors", () => {
  assert.equal(normalizeSource("a /* c */ b // x\n c"), "abc");
  assert.equal(normalizeSource('a "b c" d'), 'a"b c"d');
  assert.equal(normalizeSource("a `b ${x + 1} c` d"), "a`b ${x+1} c`d");
});

test("the handoff model cites the JS functions it models", () => {
  const spec = readFileSync(
    path.join(REPO, "models", "self-update-handoff", "SelfUpdateHandoff.tla"),
    "utf8",
  );
  for (const needle of [
    "afterInstall",
    "restartWhenIdle",
    "settleDone",
    "waitAndRestart",
    "queueBuild",
    "customize.restart",
    "ReportHandoffRestarting",
  ]) {
    assert.match(spec, new RegExp(needle.replace(".", "\\.")), `model must cite ${needle}`);
  }
});

test("every covered handoff function body matches its pinned normalized hash", () => {
  assert.equal(COVERED.length, Object.keys(PINNED).length);
  for (const { file, name } of COVERED) {
    assert.ok(PINNED[pinKey(file, name)], `missing pin for ${name} in ${file}`);
  }
  const result = checkPins(REPO);
  if (!result.ok) {
    assert.fail(result.mismatches.map(pinDriftMessage).join("\n\n"));
  }
});

test("a comment-only or whitespace-only edit does not change a covered hash", () => {
  const file = "src/local/customize/update.mjs";
  const src = readFileSync(path.join(REPO, file), "utf8");
  const body = extractFunction(src, "settleDone");
  const padded = body.replace("{", "{\n  // scratch comment\n");
  assert.equal(hashNormalized(padded), PINNED[pinKey(file, "settleDone")]);
});

test("prefix fixture is accepted only on an explicit JobDoneIsTerminal violation", () => {
  const hit = {
    code: 1,
    timedOut: false,
    output: "Error: Invariant JobDoneIsTerminal is violated.",
  };
  assert.equal(prefixCounterexampleError(hit), null);
  assert.match(
    prefixCounterexampleError({ code: 1, timedOut: true, output: "" }) ?? "",
    /timed out/,
  );
  assert.match(
    prefixCounterexampleError({
      code: 1,
      timedOut: false,
      output: "Error: The exception was a java.lang.OutOfMemoryError",
    }) ?? "",
    /parse\/runtime error/,
  );
  assert.match(
    prefixCounterexampleError({ code: 0, timedOut: false, output: "Model checking completed" }) ??
      "",
    /must violate JobDoneIsTerminal/,
  );
  assert.match(
    prefixCounterexampleError({
      code: 1,
      timedOut: false,
      output: "Error: Invariant AtMostOneRestart is violated.",
    }) ?? "",
    /must violate JobDoneIsTerminal/,
  );
});

test("package.json wires self-update-handoff:check to the handoff runner (do not spawn Java here)", () => {
  const pkg = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  assert.equal(
    pkg.scripts["self-update-handoff:check"],
    "node scripts/check-self-update-handoff.mjs",
  );
  const workflow = readFileSync(path.join(REPO, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(workflow, /npm run self-update-handoff:check/);
});
