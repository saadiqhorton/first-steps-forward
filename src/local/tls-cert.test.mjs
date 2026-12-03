import test from "node:test";
import assert from "node:assert/strict";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { certFingerprintSha256, ensureCertificate } from "./tls-cert.mjs";

const root = mkdtempSync(path.join(os.tmpdir(), "ade-cert-"));
process.once("exit", () => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => path.join(root, `d${n++}`);
const valid = ({ key, cert }) => new X509Certificate(cert).checkPrivateKey(createPrivateKey(key));

test("makes a P-256 pair with 0700/0600 modes, and reuses it", async () => {
  const dir = fresh();
  const first = await ensureCertificate(dir);
  assert.ok(valid(first));
  assert.equal(
    new X509Certificate(first.cert).publicKey.asymmetricKeyDetails.namedCurve,
    "prime256v1",
  );
  assert.equal(statSync(path.join(dir, "tls")).mode & 0o777, 0o700);
  for (const name of ["key.pem", "cert.pem"])
    assert.equal(statSync(path.join(dir, "tls", name)).mode & 0o777, 0o600);
  assert.deepEqual((await ensureCertificate(dir)).fingerprint, first.fingerprint);
  assert.equal(first.fingerprint, certFingerprintSha256(first.cert));
});

test("a certificate without a key is replaced by a whole new pair, with no leftovers", async () => {
  const dir = fresh();
  const first = await ensureCertificate(dir);
  rmSync(path.join(dir, "tls", "key.pem"));
  const second = await ensureCertificate(dir);
  assert.ok(valid(second));
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.deepEqual(readdirSync(path.join(dir, "tls")).sort(), ["cert.pem", "key.pem"]);
});

test("empty, garbage and mismatched files are never accepted", async () => {
  const dir = fresh();
  const first = await ensureCertificate(dir);
  const other = await ensureCertificate(fresh());
  for (const damage of [
    () => writeFileSync(path.join(dir, "tls", "key.pem"), ""),
    () => writeFileSync(path.join(dir, "tls", "key.pem"), "not a key"),
    () => writeFileSync(path.join(dir, "tls", "cert.pem"), "not a certificate PRIVATE KEY"),
    () => {
      writeFileSync(path.join(dir, "tls", "cert.pem"), first.cert);
      writeFileSync(path.join(dir, "tls", "key.pem"), other.key);
    },
  ]) {
    damage();
    const repaired = await ensureCertificate(dir);
    assert.ok(valid(repaired));
    assert.equal(readFileSync(path.join(dir, "tls", "key.pem"), "utf8"), repaired.key);
  }
});

test("existing files are tightened to 0600", async () => {
  const dir = fresh();
  const first = await ensureCertificate(dir);
  for (const name of ["key.pem", "cert.pem"]) {
    const { chmodSync } = await import("node:fs");
    chmodSync(path.join(dir, "tls", name), 0o644);
  }
  assert.equal((await ensureCertificate(dir)).fingerprint, first.fingerprint);
  for (const name of ["key.pem", "cert.pem"])
    assert.equal(statSync(path.join(dir, "tls", name)).mode & 0o777, 0o600);
});

test("concurrent first starts agree on one valid pair", async () => {
  const dir = fresh();
  const results = await Promise.all(Array.from({ length: 6 }, () => ensureCertificate(dir)));
  assert.equal(new Set(results.map((r) => r.fingerprint)).size, 1);
  for (const result of results) assert.ok(valid(result));
  const onDisk = await ensureCertificate(dir);
  assert.equal(onDisk.fingerprint, results[0].fingerprint);
  assert.deepEqual(readdirSync(path.join(dir, "tls")).sort(), ["cert.pem", "key.pem"]);
});
