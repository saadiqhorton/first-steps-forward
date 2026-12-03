// The production ADE server: one node:http listener for the built UI, the
// local API, and the agent-browser stream. `npm run dev` mounts the same API
// and stream on Vite's server instead (adeLocalApi in ade-local.mjs).
import { createReadStream, promises as fs } from "node:fs";
import { promisify } from "node:util";
import { constants, brotliCompress, gzip } from "node:zlib";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import {
  handle,
  handleUpgrade,
  setListenAddress,
  setTlsFingerprint,
  signInFromLink,
  start,
} from "./ade-local.mjs";
import { isLoopbackHost } from "./bind-host.mjs";
import { ensureCertificate } from "./tls-cert.mjs";
import { createTlsPortServer } from "./tls-port.mjs";
import { DEFAULT_PORT } from "../shared/runtime-contract.mjs";

// TanStack Start's SPA build writes the app shell here (spa.prerender.outputPath).
const SHELL = "_shell.html";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".webmanifest": "application/manifest+json",
};

/**
 * Starts ADE: loads the workspace, then listens. Resolves once listening.
 * Bound to anything but loopback (`ade --remote`, `--host`), the same port also answers TLS with
 * ADE's own certificate (ADR 0006); a loopback-only ADE stays plain HTTP. `tls` forces either.
 * @param {{ host?: string, port?: number, staticDir: string, tls?: boolean }} options
 *   `staticDir` is the SPA build's client directory (assets plus the shell HTML).
 * @returns {Promise<import("node:net").Server & { closeAllConnections: () => void }>}
 *   plain `http.Server` when loopback-only
 */
export async function startAdeServer({
  host = "127.0.0.1",
  port = DEFAULT_PORT,
  staticDir,
  tls = !isLoopbackHost(host),
}) {
  await start();
  const root = path.resolve(staticDir);
  const listener = (req, res) => {
    const pathname = requestPath(req.url);
    if (pathname === null) return send(res, 400, "Bad request");
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      handle(req, res).catch((error) => {
        if (res.headersSent) return res.destroy();
        res.statusCode = 500;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: error?.message ?? String(error) }));
      });
      return;
    }
    if (signInFromLink(req, res)) return;
    serveStatic(root, pathname, req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else send(res, 500, "Internal server error");
    });
  };
  const upgrade = (req, socket, head) => {
    if (handleUpgrade(req, socket, head)) return;
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
  };
  const plain = http.createServer(listener);
  plain.on("upgrade", upgrade);
  let server = plain;
  let fingerprint = null;
  if (tls) {
    const made = await ensureCertificate(path.join(os.homedir(), ".ade"));
    fingerprint = made.fingerprint;
    const secure = https.createServer(
      { key: made.key, cert: made.cert, minVersion: "TLSv1.2" },
      listener,
    );
    secure.on("upgrade", upgrade);
    server = createTlsPortServer({ http: plain, https: secure });
    server.once("close", () => setTlsFingerprint(null));
  }
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve(undefined);
    });
  });
  setListenAddress(server.address());
  setTlsFingerprint(fingerprint);
  return server;
}

/** The request's path, still percent-encoded; null when it cannot be parsed. */
function requestPath(url = "/") {
  try {
    // Prefix origin-form targets so "//x" stays a path instead of becoming a host.
    return new URL(url.startsWith("/") ? `http://ade${url}` : url).pathname;
  } catch {
    return null;
  }
}

function send(res, status, text) {
  res.statusCode = status;
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.end(text);
}

/**
 * Serves a file from `root`. A path that names no file and has no extension is
 * a client route, so it gets the SPA shell; a missing asset is a plain 404.
 */
async function serveStatic(root, pathname, req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("allow", "GET, HEAD");
    return send(res, 405, "Method not allowed");
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return send(res, 400, "Bad request");
  }
  if (decoded.includes("\0")) return send(res, 400, "Bad request");
  // Decoding can turn %2e%2e%2f into "../", so the resolved path is what gets checked.
  const file = path.resolve(root, `.${decoded}`);
  if (file !== root && !file.startsWith(root + path.sep)) return send(res, 404, "Not found");
  const stat = await fs.stat(file).catch(() => null);
  // Vite content-hashes everything under /assets/, so a name never changes meaning;
  // everything else (the shell above all) must be revalidated to pick up a new build.
  const hashed = path.relative(root, file).startsWith(`assets${path.sep}`);
  if (stat?.isFile()) return sendFile(file, stat, hashed, req, res);
  if (path.extname(decoded)) return send(res, 404, "Not found");
  const shell = path.join(root, SHELL);
  const shellStat = await fs.stat(shell).catch(() => null);
  if (!shellStat?.isFile()) return send(res, 404, "Not found (run `npm run build` first)");
  return sendFile(shell, shellStat, false, req, res);
}

const COMPRESSIBLE = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".txt",
  ".webmanifest",
]);
const compress = {
  br: (data) =>
    promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
  gzip: promisify(gzip),
};
/** Compressed copies of the build's files, made once each: file, version and encoding to bytes. */
const compressed = new Map();

/** The build is a few megabytes, which a phone on Wi-Fi feels; this machine does not. */
function encodingFor(file, stat, req) {
  if (stat.size < 1024 || !COMPRESSIBLE.has(path.extname(file).toLowerCase())) return null;
  const accepted = String(req.headers["accept-encoding"] ?? "");
  return /\bbr\b/.test(accepted) ? "br" : /\bgzip\b/.test(accepted) ? "gzip" : null;
}

function compressedFile(file, tag, encoding) {
  const key = `${encoding} ${tag} ${file}`;
  let data = compressed.get(key);
  if (!data) {
    data = fs.readFile(file).then(compress[encoding]);
    data.catch(() => compressed.delete(key));
    compressed.set(key, data);
  }
  return data;
}

async function sendFile(file, stat, immutable, req, res) {
  const tag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  res.setHeader(
    "content-type",
    TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
  );
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("etag", tag);
  res.setHeader("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
  const encoding = encodingFor(file, stat, req);
  if (COMPRESSIBLE.has(path.extname(file).toLowerCase())) res.setHeader("vary", "accept-encoding");
  if (req.headers["if-none-match"] === tag) {
    res.statusCode = 304;
    return res.end();
  }
  res.statusCode = 200;
  if (encoding) {
    const data = await compressedFile(file, tag, encoding);
    res.setHeader("content-encoding", encoding);
    res.setHeader("content-length", data.length);
    return res.end(req.method === "HEAD" ? undefined : data);
  }
  res.setHeader("content-length", stat.size);
  if (req.method === "HEAD") return res.end();
  await new Promise((resolve, reject) => {
    const stream = createReadStream(file);
    stream.on("error", reject);
    res.on("close", resolve);
    stream.pipe(res);
  });
}
