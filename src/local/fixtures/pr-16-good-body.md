Agents keep shipping empty `child.stdin?.on("error", () => {})` listeners and tests that call `child.stdin.emit("error")`, so peer-gone EPIPE races stay uncaught and regressions stay green. ESLint `ade/no-empty-error-listener` / `ade/no-synthetic-stdio-error`, `ignorePeerGoneErrors` / Pi `failStdin`, and the piped-child helper make those mistakes fail the suite instead.

## Before / After

**Before** (PR #13 line at `cad0bff`)

```
FAIL ade/no-empty-error-listener: Do not attach an empty 'error' listener. Use ignorePeerGoneErrors from src/local/peer-gone-errors.mjs (or a real handler like failStdin).
```

**After** (same rule on `failStdin` / flood+kill tests)

```
eslint: 0 errors
Pi RPC interrupt abort write does not throw uncaught EPIPE on a closed stdin: pass
```

## Verify

1. `npm run lint` — empty listener and synthetic `emit('error')` are errors.
2. `npm test -- src/local/pi-rpc.interrupt-stdin-epipe.test.mjs` — real flood+kill EPIPE stays caught.
3. `sh .agents/skills/concise-pr-description/scripts/check-pr-body.sh` on this body — `RESULT: PASS`.
