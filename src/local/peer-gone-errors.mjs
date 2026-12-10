// When a peer (agent child stdin, WebSocket, etc.) dies mid-write, Node emits
// an 'error' on the local end (often EPIPE). The close/exit path already reports
// that the peer is gone; the write error itself is not the story. Call this
// instead of hand-rolling `.on("error", () => {}).`

/**
 * Attach the only supported peer-gone 'error' listener. Adapters and stream
 * owners must use this helper; empty error listeners are lint-forbidden.
 * @param {{ on?: Function } | null | undefined} emitter
 */
export function ignorePeerGoneErrors(emitter) {
  emitter?.on?.("error", onPeerGoneError);
}

function onPeerGoneError() {
  // Intentional: peer exit is reported on the close/exit path.
}
