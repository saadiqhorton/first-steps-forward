// A man in the middle in front of a real ADE: it terminates TLS with its OWN self-signed
// certificate (made with ADE's own generator, in a scratch folder), opens a new TLS connection
// to the real server and relays every byte both ways, so it reads everything the app sends.
// Plain-HTTP connections (the hello the app asks first) are relayed untouched.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { handleStreamErrors } from "../../src/local/peer-gone-errors.mjs";
import { ensureCertificate } from "../../src/local/tls-cert.mjs";
import { tmpRoot } from "./helpers.ts";
import { HOST, freePort } from "./real-ade.ts";

export type MitmProxy = {
  port: number;
  origin: string;
  fingerprint: string;
  /** Everything the app sent through the TLS side, decrypted. */
  seen(): string;
  close(): Promise<void>;
};

export async function startMitm(upstreamPort: number): Promise<MitmProxy> {
  const root = tmpRoot();
  const dir = mkdtempSync(path.join(root, "m"));
  mkdirSync(dir, { recursive: true });
  const made = (await ensureCertificate(dir)) as { key: string; cert: string; fingerprint: string };
  let seen = "";
  const sockets = new Set<net.Socket>();
  const track = (s: net.Socket) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    handleStreamErrors(s, {
      onError: () => {
        s.destroy();
      },
    });
  };
  const tlsServer = tls.createServer({ key: made.key, cert: made.cert }, (clear) => {
    track(clear);
    const upstream = tls.connect({ host: HOST, port: upstreamPort, rejectUnauthorized: false });
    track(upstream);
    clear.on("data", (chunk) => (seen += chunk.toString("latin1")));
    clear.pipe(upstream);
    upstream.pipe(clear);
  });
  tlsServer.on("tlsClientError", () => undefined);
  const server = net.createServer({ pauseOnConnect: true }, (socket) => {
    track(socket);
    socket.once("readable", () => {
      const first = socket.read(1) as Buffer | null;
      if (!first) {
        socket.destroy();
        return;
      }
      socket.unshift(first);
      if (first[0] === 0x16) {
        tlsServer.emit("connection", socket);
        return;
      }
      const upstream = net.connect(upstreamPort, HOST);
      track(upstream);
      socket.pipe(upstream);
      upstream.pipe(socket);
      socket.resume();
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, HOST, resolve));
  return {
    port,
    origin: `http://${HOST}:${port}`,
    fingerprint: made.fingerprint,
    seen: () => seen,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      tlsServer.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
