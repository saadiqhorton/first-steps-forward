// Certificate fingerprints: SHA-256 over a certificate's DER bytes, as lowercase hex.
// ADE's own certificate is self-signed and pinned by this value (ADR 0006), never trusted
// through a certificate authority.
import { createHash } from "node:crypto";

const FULL = /^[0-9a-f]{64}$/;

export const isFingerprint = (value: unknown): value is string => typeof value === "string" && FULL.test(value);

export const fingerprintOfDer = (der: Uint8Array): string => createHash("sha256").update(der).digest("hex");

/** SHA-256 of a PEM certificate's DER (what Chromium hands `setCertificateVerifyProc`). */
export function fingerprintOfPem(pem: string): string | null {
  const body = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/.exec(pem)?.[1];
  if (!body) return null;
  const der = Buffer.from(body.replace(/\s+/g, ""), "base64");
  return der.length ? fingerprintOfDer(der) : null;
}

/**
 * What the shell shows for comparing with Settings → Devices on the server: the first 8
 * groups of 4 hex characters. Same format as ADE's Devices section.
 */
export function shortFingerprint(fingerprint: string): string {
  const groups = fingerprint.replace(/[^0-9a-f]/gi, "").toLowerCase().match(/.{1,4}/g) ?? [];
  const shown = groups.slice(0, 8).join(" ");
  return groups.length > 8 ? `${shown} …` : shown;
}

export const derToPem = (der: Uint8Array): string =>
  `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString("base64").replace(/(.{64})/g, "$1\n").trim()}\n-----END CERTIFICATE-----\n`;
