// Typed server addresses. A bare IP or host becomes http://<host>:<defaultPort>
// (ADE's port, 3100); host:port and full http/https URLs are kept as typed. The
// sign-in link (`…/?token=…`, ADR 0004) is accepted: the token rides on the first
// load only and never reaches `origin`, which is the only part that is saved.

export const ADE_PORT = 3100;

export type ParsedAddress = {
  ok: true;
  /** scheme://host:port, no path, no token. This is what gets saved. */
  origin: string;
  /** What the server view loads first: the origin, or the typed path and query (a sign-in link). */
  loadUrl: string;
  /** Short form for the UI: host:port for http, the origin for https. */
  display: string;
  hostname: string;
  /** A name for the rail: the first DNS label, or the whole IP. */
  name: string;
  hasToken: boolean;
};
export type AddressError = { ok: false; error: string };

const EMPTY = "Type an address, like `192.168.1.40` or `studio-mac:3100`.";

export function parseAddress(raw: string, defaultPort: number = ADE_PORT): ParsedAddress | AddressError {
  let text = String(raw ?? "").trim();
  if (!text) return { ok: false, error: EMPTY };
  if (/\s/.test(text)) return { ok: false, error: "An address can't contain spaces." };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1]?.toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https")
    return { ok: false, error: `ADE Desktop opens http and https addresses, not ${scheme}://.` };
  const explicitScheme = Boolean(scheme);
  if (!explicitScheme) {
    // A bare IPv6 literal (fe80::1) has several colons and no brackets: bracket it.
    const hostPart = text.split(/[/?#]/, 1)[0] ?? "";
    if ((hostPart.match(/:/g)?.length ?? 0) > 1 && !hostPart.startsWith("["))
      text = `[${hostPart}]${text.slice(hostPart.length)}`;
    text = `http://${text}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: `That doesn't look like an address. ${EMPTY}` };
  }
  if (url.username || url.password)
    return { ok: false, error: "Leave out the user name and password; ADE signs you in itself." };
  if (!url.hostname) return { ok: false, error: EMPTY };
  if (!explicitScheme && !url.port) url.port = String(defaultPort);
  const origin = url.origin;
  const hasPathOrQuery = url.pathname !== "/" || url.search !== "";
  const loadUrl = hasPathOrQuery ? `${origin}${url.pathname}${url.search}` : `${origin}/`;
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const display = url.protocol === "https:" ? origin : url.host;
  return {
    ok: true,
    origin,
    loadUrl,
    display,
    hostname,
    name: serverName(hostname),
    hasToken: url.searchParams.has("token"),
  };
}

export function isIpAddress(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

export function serverName(hostname: string): string {
  if (isIpAddress(hostname)) return hostname;
  return hostname.split(".")[0] || hostname;
}

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

/** Short form of a saved origin for the UI. */
export function displayOf(origin: string): string {
  try {
    const url = new URL(origin);
    return url.protocol === "https:" ? url.origin : url.host;
  } catch {
    return origin;
  }
}

/** The shell renderer's custom scheme, as `URL.protocol` reports it. */
const SHELL_PROTOCOL = "ade-shell:";

/**
 * True when `url` is on exactly `origin` (scheme, host and port). Compared field by field:
 * `URL.origin` is the string "null" for opaque origins (file:, data:, and custom schemes such as
 * ade-shell:), so two different opaque URLs would otherwise look equal. Only the app's own
 * shell scheme with a non-empty host is compared that way (`protocol` + `host`).
 */
export function sameOrigin(url: string, origin: string): boolean {
  try {
    const a = new URL(url);
    const b = new URL(origin);
    if (a.protocol !== b.protocol) return false;
    if (a.protocol === "http:" || a.protocol === "https:") return a.origin !== "null" && a.origin === b.origin;
    if (a.protocol === SHELL_PROTOCOL) return a.host !== "" && a.host === b.host && a.username === "" && a.password === "";
    return false;
  } catch {
    return false;
  }
}

/** Only http and https may leave the app for the OS browser. */
export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
