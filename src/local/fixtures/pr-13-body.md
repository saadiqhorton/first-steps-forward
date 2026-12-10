## Summary

Intermittent `write EPIPE` in `ade-local.enjoy.test.mjs` (`harness update is 409 while that agent has a working session`) came from Pi RPC stdin writes racing `interrupt()`: that path aborts the turn (so `abortPi` writes `clear_queue`/`abort`) and `stopProcess()`s the child in the same tick. ACP's `createRpc` attaches an output error listener so peer-gone writes are not uncaught; `pi-rpc` did not.

Seen in PR #11 Full suite: https://github.com/saadiqhorton/first-steps-forward/actions/runs/48454437789

## Fix

- Listen on `child.stdin` `error` and reject every pending waiter (no empty swallow).
- Pipe-closed codes (`EPIPE`, `ERR_STREAM_DESTROYED`, `ECONNRESET`) → `Pi RPC process exited.`
- Any other stdin error also emits on the turn's normal failure path.
- Write failures use the same classification.

## Test

`src/local/pi-rpc.interrupt-stdin-epipe.test.mjs`: real child via `spawnCommand`, then `abort` + `stopProcess` in the same tick. Arms the interrupt write so the closed-pipe failure mode (`afterWriteDispatched` EPIPE) is deterministic.

## Measured counts

| Loop | main (buggy) | branch (fix) |
| --- | --- | --- |
| interrupt EPIPE test ×200 | **200 EPIPE / 0 pass** | **0 EPIPE / 200 pass** |
| `ade-local.enjoy.test.mjs` ×30 | — | **30 pass / 0 EPIPE** |

## Checks

Local: typecheck, lint, build, token-audit, test, desktop:check — all passed.

Do **not** merge until Full suite is green.
