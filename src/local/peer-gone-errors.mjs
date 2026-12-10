// When a peer (agent child stdin, WebSocket, TLS socket, etc.) dies mid-write,
// Node emits 'error' on the local end (often EPIPE / ECONNRESET /
// ERR_STREAM_DESTROYED). The close/exit path already reports that the peer is
// gone; those codes are not the story. Every other error must reach the owner.

/** Codes that mean the peer (or local end after destroy) is already gone. */
export const PEER_GONE_CODES = Object.freeze(
  new Set([
    "EPIPE", // write after the peer closed the pipe / socket
    "ECONNRESET", // peer reset the connection
    "ERR_STREAM_DESTROYED", // write after stream.destroy() (teardown race)
  ]),
);

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isPeerGoneError(error) {
  return PEER_GONE_CODES.has(
    error && typeof error === "object" && "code" in error ? error.code : undefined,
  );
}

/**
 * Attach a stream/socket 'error' listener that ignores only peer-gone codes.
 * Callers must supply `onError` for everything else — there is no default.
 *
 * @param {{ on?: Function } | null | undefined} emitter
 * @param {{ onError: (error: unknown) => void }} options
 */
export function handleStreamErrors(emitter, { onError }) {
  if (typeof onError !== "function") {
    throw new TypeError("handleStreamErrors requires onError");
  }
  emitter?.on?.("error", (error) => {
    if (isPeerGoneError(error)) return;
    onError(error);
  });
}
