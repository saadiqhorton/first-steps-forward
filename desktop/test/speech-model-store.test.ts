// The model download state machine, with an injected fetch: no network, a temp folder.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { SpeechStatus } from "../shared/speech.ts";
import { parseManifest, totalSize, type ModelManifest } from "../main/speech/manifest.ts";
import { ModelStore, type FetchLike } from "../main/speech/model-store.ts";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const A = Buffer.from("a".repeat(1000));
const B = Buffer.from("tokens\n");
const manifest: ModelManifest = {
  id: "t1",
  name: "Test model",
  license: "MIT",
  languages: ["en"],
  files: [
    { name: "a.bin", url: "https://example.test/a", size: A.length, sha256: sha(A) },
    { name: "tokens.txt", url: "https://example.test/b", size: B.length, sha256: sha(B) },
  ],
};

async function temp() {
  return mkdtemp(path.join(tmpdir(), "speech-store-"));
}

function bodies(map: Record<string, Buffer>, overrides: Record<string, () => Response> = {}): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(url);
    if (overrides[url]) return overrides[url]();
    const body = map[url];
    return body ? new Response(new Uint8Array(body)) : new Response("nope", { status: 404 });
  }) as unknown as FetchLike & { calls: string[] };
  fn.calls = calls;
  return fn;
}
const GOOD = { "https://example.test/a": A, "https://example.test/b": B };

function make(dir: string, fetch: FetchLike, m = manifest) {
  const states: SpeechStatus[] = [];
  const store: ModelStore = new ModelStore({ dir, manifest: m, fetch, onChange: () => states.push(store.status()) });
  return { store, states };
}

test("nothing is fetched until download() is called; an empty folder is 'absent' with the size", async () => {
  const root = await temp();
  const fetch = bodies(GOOD);
  const { store } = make(path.join(root, "m"), fetch);
  assert.equal(store.status().state, "checking");
  await store.init();
  assert.deepEqual(store.status(), { state: "absent", sizeBytes: totalSize(manifest), languages: ["en"], modelName: "Test model", license: "MIT" });
  assert.equal(fetch.calls.length, 0);
  assert.equal(store.readyDir(), null);
});

test("download: absent -> downloading (with progress) -> ready, files verified and moved into place", async () => {
  const root = await temp();
  const dir = path.join(root, "m");
  const { store, states } = make(dir, bodies(GOOD));
  await store.init();
  assert.deepEqual(await store.download(), { ok: true });
  const kinds = states.map((s) => s.state);
  assert.deepEqual([...new Set(kinds)], ["absent", "downloading", "ready"]);
  const progress = states.filter((s) => s.state === "downloading").map((s) => (s as { receivedBytes: number }).receivedBytes);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), totalSize(manifest));
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b));
  assert.equal(store.readyDir(), dir);
  assert.equal((await readFile(path.join(dir, "a.bin"))).equals(A), true);
  assert.equal((await readdir(root)).includes("m.partial"), false, "no partial folder is left");
});

test("a restart finds the verified model without fetching", async () => {
  const root = await temp();
  const dir = path.join(root, "m");
  const first = make(dir, bodies(GOOD));
  await first.store.init();
  await first.store.download();
  const fetch = bodies(GOOD);
  const again = make(dir, fetch);
  await again.store.init();
  assert.equal(again.store.status().state, "ready");
  assert.equal(fetch.calls.length, 0);
});

test("files copied in by hand are accepted only if their hashes match", async () => {
  const root = await temp();
  const dir = path.join(root, "m");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "a.bin"), A);
  await writeFile(path.join(dir, "tokens.txt"), B);
  const ok = make(dir, bodies({}));
  await ok.store.init();
  assert.equal(ok.store.status().state, "ready");
  const bad = await temp();
  await mkdir(path.join(bad, "m"), { recursive: true });
  await writeFile(path.join(bad, "m", "a.bin"), Buffer.from("b".repeat(1000))); // right size, wrong bytes
  await writeFile(path.join(bad, "m", "tokens.txt"), B);
  const wrong = make(path.join(bad, "m"), bodies({}));
  await wrong.store.init();
  assert.equal(wrong.store.status().state, "absent");
});

test("a hash mismatch is refused, thrown away, and reported; retry works", async () => {
  const root = await temp();
  const dir = path.join(root, "m");
  const evil = Buffer.from("b".repeat(1000));
  let tamper = true;
  const fetch = bodies(GOOD, { "https://example.test/a": () => new Response(new Uint8Array(tamper ? evil : A)) });
  const { store } = make(dir, fetch);
  await store.init();
  const result = await store.download();
  assert.equal(result.ok, false);
  const status = store.status();
  assert.equal(status.state, "error");
  assert.match((status as { message: string }).message, /a\.bin doesn't match/);
  assert.equal(store.readyDir(), null);
  await assert.rejects(stat(dir), "nothing was put in place");
  await assert.rejects(stat(`${dir}.partial`), "the partial folder is removed");
  tamper = false;
  assert.deepEqual(await store.download(), { ok: true });
  assert.equal(store.status().state, "ready");
});

test("HTTP errors, short files and long files each say what went wrong", async () => {
  const cases: [string, Record<string, () => Response>, RegExp][] = [
    ["404", { "https://example.test/b": () => new Response("x", { status: 404 }) }, /answered 404 for tokens\.txt/],
    ["short", { "https://example.test/a": () => new Response(new Uint8Array(A.subarray(0, 10))) }, /came down incomplete \(10 of 1000/],
    ["long", { "https://example.test/a": () => new Response(new Uint8Array(Buffer.concat([A, A]))) }, /larger than expected/],
  ];
  for (const [name, overrides, message] of cases) {
    const root = await temp();
    const { store } = make(path.join(root, "m"), bodies(GOOD, overrides));
    await store.init();
    const result = await store.download();
    assert.equal(result.ok, false, name);
    assert.match(result.ok ? "" : result.message, message, name);
    assert.equal(store.status().state, "error", name);
  }
});

test("a network failure is reported honestly, not as success", async () => {
  const root = await temp();
  const fetch: FetchLike = async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  };
  const { store } = make(path.join(root, "m"), fetch);
  await store.init();
  const result = await store.download();
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /Couldn't reach the download server \(fetch failed: ENOTFOUND\)/);
  assert.equal(store.ready(), false);
});

test("cancel stops the download, leaves nothing behind and returns to 'absent'", async () => {
  const root = await temp();
  const dir = path.join(root, "m");
  const fetch: FetchLike = async (_url, { signal }) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(100));
          signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
      }),
    );
  const { store } = make(dir, fetch);
  await store.init();
  const job = store.download();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(store.status().state, "downloading");
  store.cancel();
  const result = await job;
  assert.deepEqual(result, { ok: false, message: "Download canceled." });
  assert.equal(store.status().state, "absent");
  await assert.rejects(stat(`${dir}.partial`));
});

test("download() while downloading joins the same job; while ready it does nothing", async () => {
  const root = await temp();
  const fetch = bodies(GOOD);
  const { store } = make(path.join(root, "m"), fetch);
  await store.init();
  const [one, two] = [store.download(), store.download()];
  assert.equal(one, two);
  await one;
  const calls = fetch.calls.length;
  assert.deepEqual(await store.download(), { ok: true });
  assert.equal(fetch.calls.length, calls);
});

test("an http link is refused unless the (test) manifest allows it; a redirect to http is refused", async () => {
  const root = await temp();
  const insecure: ModelManifest = { ...manifest, files: manifest.files.map((f) => ({ ...f, url: f.url.replace("https", "http") })) };
  const refused = make(path.join(root, "m"), bodies({}), insecure);
  await refused.store.init();
  const result = await refused.store.download();
  assert.match(result.ok ? "" : result.message, /insecure link/);

  const redirected = make(
    path.join(root, "r"),
    async () => Object.defineProperty(new Response(new Uint8Array(A)), "url", { value: "http://elsewhere.test/a" }),
  );
  await redirected.store.init();
  const second = await redirected.store.download();
  assert.match(second.ok ? "" : second.message, /redirected to an insecure link/);
});

test("the shipped manifest is pinned: https, a fixed Hugging Face commit, sha-256 for every file", async () => {
  const { DEFAULT_MANIFEST } = await import("../main/speech/manifest.ts");
  for (const file of DEFAULT_MANIFEST.files) {
    assert.match(file.url, /^https:\/\/huggingface\.co\/csukuangfj\/[^/]+\/resolve\/[0-9a-f]{40}\//, file.name);
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(file.size > 0);
  }
  assert.equal(DEFAULT_MANIFEST.license, "Apache-2.0");
  assert.deepEqual(DEFAULT_MANIFEST.languages, ["en"]);
  assert.equal(totalSize(DEFAULT_MANIFEST), 72_654_256);
  assert.throws(() => parseManifest({ id: "../x" }));
  assert.doesNotThrow(() => parseManifest(JSON.parse(JSON.stringify(manifest))));
});
