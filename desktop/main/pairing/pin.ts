// Pinning a server's certificate inside its own session partition (ADR 0006). Chromium would
// reject ADE's self-signed certificate; this accepts exactly the pinned one for that host and
// nothing else for it. Every other host keeps Chromium's own verification (-3).
import { fingerprintOfPem } from "./fingerprint.ts";

type VerifyRequest = { hostname: string; certificate: { data: string } };
type VerifyCallback = (verificationResult: number) => void;

const OK = 0;
const FAIL = -2;
const DEFAULT = -3;

const normalize = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

/**
 * @param host the server's host (as in its URL, brackets optional)
 * @param pinned the SHA-256 hex it must present; read on every check so a re-pair takes effect
 */
export function pinVerifyProc(host: string, pinned: () => string | null) {
  const want = normalize(host);
  return (request: VerifyRequest, callback: VerifyCallback): void => {
    if (normalize(request.hostname) !== want) return callback(DEFAULT);
    const expected = pinned();
    const seen = fingerprintOfPem(request.certificate.data);
    callback(expected && seen && seen === expected ? OK : FAIL);
  };
}

/** `app.on("certificate-error")`: never accept a certificate Chromium rejected. */
export function denyCertificateError(
  event: { preventDefault(): void },
  _webContents: unknown,
  _url: string,
  _error: string,
  _certificate: unknown,
  callback: (isTrusted: boolean) => void,
): void {
  event.preventDefault();
  callback(false);
}
