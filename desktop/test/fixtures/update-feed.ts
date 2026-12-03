// A generic electron-updater feed on an ephemeral port: `latest-linux.yml` offering a newer
// AppImage that downloads slowly (so progress is visible), plus its bytes. No network.
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export type Feed = {
  /** http://127.0.0.1:port/ (what ADE_DESKTOP_UPDATE_URL points at). */
  url: string;
  version: string;
  hits: string[];
  close(): Promise<void>;
};

export async function startUpdateFeed(opts: { version?: string; notes?: string; bytes?: number; chunkMs?: number } = {}): Promise<Feed> {
  const version = opts.version ?? "9.9.9";
  const name = `ADE-Desktop-${version}-linux-x86_64.AppImage`;
  const body = Buffer.alloc(opts.bytes ?? 4_000_000, 7);
  const sha512 = createHash("sha512").update(body).digest("base64");
  const notes = opts.notes ?? "<p>Faster start.</p><ul><li>Fixes &amp; polish</li></ul>";
  const yml = [
    `version: ${version}`,
    "files:",
    `  - url: ${name}`,
    `    sha512: ${sha512}`,
    `    size: ${body.length}`,
    `path: ${name}`,
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-03T00:00:00.000Z'",
    "releaseNotes: |",
    ...notes.split("\n").map((l) => `  ${l}`),
    "",
  ].join("\n");
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    if (pathname === "/latest-linux.yml") {
      res.writeHead(200, { "content-type": "text/yaml" });
      return res.end(yml);
    }
    if (pathname === `/${name}`) {
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": body.length });
      let at = 0;
      const chunk = 200_000;
      const tick = () => {
        if (res.destroyed) return;
        if (at >= body.length) {
          res.end();
          return;
        }
        res.write(body.subarray(at, at + chunk));
        at += chunk;
        setTimeout(tick, opts.chunkMs ?? 200);
      };
      return tick();
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/`,
    version,
    hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
