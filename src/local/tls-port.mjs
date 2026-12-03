// One port, two protocols. A net.Server accepts every connection paused, peeks at its first byte,
// and hands the socket to an https.Server when that byte is 0x16 (a TLS handshake record) or to
// the plain http.Server otherwise. Plain-HTTP clients see exactly what they saw before; the
// servers are the caller's, so both run the same request and upgrade handlers.
import net from "node:net";

/** First byte of every TLS record that starts a handshake; no HTTP method starts with it. */
const TLS_HANDSHAKE = 0x16;

/**
 * @param {{
 *   http: import("node:http").Server,
 *   https: import("node:https").Server,
 *   peekTimeoutMs?: number,
 * }} options a connection that sends nothing for `peekTimeoutMs` is dropped
 * @returns {net.Server & { closeAllConnections: () => void }} listen on this; `address()` and
 *   `close()` work as for any server. `closeAllConnections()` also covers both protocols.
 */
export function createTlsPortServer({
  http: httpServer,
  https: httpsServer,
  peekTimeoutMs = 5000,
}) {
  /** Sockets still waiting for their first byte. */
  const peeking = new Set();
  const server = /** @type {net.Server & { closeAllConnections: () => void }} */ (
    net.createServer({ pauseOnConnect: true }, (socket) => {
      peeking.add(socket);
      const timer = setTimeout(() => socket.destroy(), peekTimeoutMs);
      const fail = () => {
        clearTimeout(timer);
        peeking.delete(socket);
        socket.destroy();
      };
      const onReadable = () => {
        const first = socket.read(1);
        if (first === null) return; // woken with nothing to read; wait for the next signal
        clearTimeout(timer);
        socket.off("readable", onReadable);
        socket.off("error", fail);
        socket.off("close", fail);
        peeking.delete(socket);
        // Put the byte back so the target server parses the whole stream.
        socket.unshift(first);
        (first[0] === TLS_HANDSHAKE ? httpsServer : httpServer).emit("connection", socket);
      };
      socket.on("readable", onReadable);
      socket.once("error", fail);
      socket.once("close", fail);
    })
  );
  server.closeAllConnections = () => {
    for (const socket of peeking) socket.destroy();
    peeking.clear();
    httpServer.closeAllConnections();
    httpsServer.closeAllConnections();
  };
  server.on("close", () => {
    for (const socket of peeking) socket.destroy();
    peeking.clear();
  });
  return server;
}
