// ADE's TLS certificate: one self-signed EC P-256 certificate, made the first time it is needed
// and kept in `<dataDir>/tls/` so its fingerprint stays stable. ADE Desktop pins that fingerprint
// instead of trusting a certificate authority, so the name and addresses in the certificate
// are informational and the certificate is never regenerated for a new address.
import { X509Certificate, createHash, createPrivateKey } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000;

/** SHA-256 over the certificate's DER encoding, as lowercase hex (64 characters). */
export function certFingerprintSha256(pem) {
  return createHash("sha256").update(new X509Certificate(pem).raw).digest("hex");
}

/** Names the certificate lists: this host, localhost and every address this machine has. */
function subjectAltNames(interfaces = os.networkInterfaces()) {
  const names = [
    { type: /** @type {const} */ ("dns"), value: "localhost" },
    { type: /** @type {const} */ ("ip"), value: "127.0.0.1" },
    { type: /** @type {const} */ ("ip"), value: "::1" },
  ];
  const host = os.hostname();
  if (host && host !== "localhost" && /^[A-Za-z0-9.-]+$/.test(host))
    names.push({ type: "dns", value: host });
  const seen = new Set(names.map((name) => name.value));
  for (const addresses of Object.values(interfaces)) {
    for (const { address, scopeid } of addresses ?? []) {
      // A link-local IPv6 address needs its zone to mean anything; leave those out.
      if (seen.has(address) || (address.includes(":") && scopeid)) continue;
      seen.add(address);
      names.push({ type: "ip", value: address });
    }
  }
  return names;
}

async function generate() {
  // tsyringe, which @peculiar/x509 uses, needs a Reflect polyfill loaded first.
  await import("reflect-metadata");
  const x509 = await import("@peculiar/x509");
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const now = Date.now();
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    name: "CN=ADE",
    keys,
    signingAlgorithm: algorithm,
    notBefore: new Date(now - 60 * 60 * 1000),
    notAfter: new Date(now + TEN_YEARS_MS),
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth], false),
      new x509.SubjectAlternativeNameExtension(subjectAltNames(), false),
    ],
  });
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  const key = `-----BEGIN PRIVATE KEY-----\n${pkcs8
    .toString("base64")
    .replace(/(.{64})/g, "$1\n")
    .trim()}\n-----END PRIVATE KEY-----\n`;
  return { key, cert: cert.toString("pem") + "\n" };
}

/**
 * The pair in `dir`, only if it is whole: both files present and non-empty, the key a private
 * key, the certificate parseable, and the two belonging together. Existing files are tightened
 * to 0600. Null for anything else.
 */
async function readValidPair(dir) {
  try {
    const [key, cert] = await Promise.all([
      fs.readFile(path.join(dir, "key.pem"), "utf8"),
      fs.readFile(path.join(dir, "cert.pem"), "utf8"),
    ]);
    if (!key.trim() || !cert.trim() || !key.includes("PRIVATE KEY")) return null;
    const parsed = new X509Certificate(cert);
    if (!parsed.checkPrivateKey(createPrivateKey(key))) return null;
    await Promise.all(["key.pem", "cert.pem"].map((name) => fs.chmod(path.join(dir, name), 0o600)));
    return { key, cert, fingerprint: certFingerprintSha256(cert) };
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LOCK_STALE_MS = 30_000;

/**
 * Makes a new pair under a lock directory, so two ADEs starting together agree on one. Files go
 * to temporary names and are renamed into place, so a crash never leaves half a pair behind
 * under the real names; a pair that turns up valid while waiting is used instead.
 */
async function generateUnderLock(dir) {
  const lock = path.join(dir, ".lock");
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await fs.mkdir(lock);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const found = await readValidPair(dir);
      if (found) return found;
      const age = Date.now() - (await fs.stat(lock).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs;
      // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
      if (age > LOCK_STALE_MS) await fs.rmdir(lock).catch(() => {});
      await sleep(50);
      continue;
    }
    try {
      const found = await readValidPair(dir);
      if (found) return found;
      const made = await generate();
      const suffix = `${process.pid}.${Date.now()}.tmp`;
      const temp = {
        key: path.join(dir, `key.pem.${suffix}`),
        cert: path.join(dir, `cert.pem.${suffix}`),
      };
      try {
        await fs.writeFile(temp.key, made.key, { mode: 0o600 });
        await fs.writeFile(temp.cert, made.cert, { mode: 0o600 });
        await fs.rename(temp.key, path.join(dir, "key.pem"));
        await fs.rename(temp.cert, path.join(dir, "cert.pem"));
      } finally {
        await Promise.all([fs.rm(temp.key, { force: true }), fs.rm(temp.cert, { force: true })]);
      }
      return { ...made, fingerprint: certFingerprintSha256(made.cert) };
    } finally {
      // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
      await fs.rmdir(lock).catch(() => {});
    }
  }
  throw new Error(
    `The certificate in ${dir} could not be made; delete that folder and start again.`,
  );
}

/**
 * The certificate and key in `<dataDir>/tls/`, made on first use (directory 0700, files 0600) and
 * reused afterwards. A missing, empty, mismatched or half-written pair is replaced as a whole.
 * @param {string} dataDir
 * @returns {Promise<{ key: string, cert: string, fingerprint: string }>}
 */
export async function ensureCertificate(dataDir) {
  const dir = path.join(dataDir, "tls");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
  await fs.chmod(dir, 0o700).catch(() => {});
  return (await readValidPair(dir)) ?? generateUnderLock(dir);
}
