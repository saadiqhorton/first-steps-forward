Empty `child.stdin?.on("error", () => {})` and named empty `onPeerGoneError` listeners swallowed every failure, so peer-gone EPIPE races and real errors both went silent. `handleStreamErrors(emitter, { onError })` ignores only peer-gone codes (`EPIPE`, `ECONNRESET`, `ERR_STREAM_DESTROYED`); `onError` is required, and lint flags empty named listeners.

## Before / After

**Before** (empty named listener shape from `2b2893c`)

```
function onPeerGoneError() { /* comment only */ }
emitter?.on?.("error", onPeerGoneError);
→ lint clean, every error swallowed
```

**After**

```
FAIL ade/no-empty-error-listener: … Use handleStreamErrors(emitter, { onError }) …
handleStreamErrors: EPIPE ignored; ERR_SOMETHING reaches onError
```

## Verify

1. `npm run lint` — empty inline and named error listeners fail; synthetic `emit('error')` fails.
2. `npm test -- src/local/peer-gone-errors.test.mjs` — EPIPE ignored; `ERR_SOMETHING` hits `onError`.
3. `sh .agents/skills/concise-pr-description/scripts/check-pr-body.sh` on this body — `RESULT: PASS`.
