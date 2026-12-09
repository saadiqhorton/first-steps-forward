# Agent traces interrogation — 2026-12-09

Phase 1 used the pstack interrogate method: restate intent, fan out four adversaries in separate git worktrees, re-run every claimed command, merge same-root-cause findings, and drop anything not proven against the production modules.

HEAD at interrogation: `c7074f838efc583d1f84d8078da55c49852421f4` (main). PRs #1–#3 are merged (thinking/lifecycle, custom ACP, steer/queue). PR #5 (install/update) was not touched.

## Intent

ADE wraps Codex (app-server, fallback `exec --json`), OpenCode (ACP on 2.x, fallback `run --format json`), Claude Code (ACP), Pi (`--mode rpc`), and user-added custom ACP harnesses. Every harness’s raw stream is decoded into a shared `SessionEvent`, then into chat messages, a bounded Activity log, SSE, and persisted JSONL under the isolated ADE data dir.

Shared kit: argv spawn only; LF-only JSONL; drop unterminated records larger than 8 MiB; 15s `{type:"heartbeat"}` while a live child is silent → live status “Still working”; abort is `{ ok: false, reason: "unfinished" }`, not a CLI failure; streamed reasoning is `thinking` and never the reply; honest quota/auth/model_not_found; Activity keeps the first thinking/text marker so token streams do not evict tool steps; last 500 log lines; `shrinkLogLine` keeps JSON valid JSON.

Persistence: append-only `{n,text}` JSONL, compact to 500, `read(after)` with `reset` after compaction. Reconnect/replay loads conversation from the workspace and logs from JSONL. Session resume stores `agentSessionId` from a `conversation` event.

Steer/queue/Stop: one slot per session; native inject when bound; otherwise interrupt-and-resend or queue-only; ADE-owned queue is visible/editable/removable; Stop while items wait does not send them.

Activity: pair tool call/result by `callId`; never dump file contents or diffs; failed steps keep a short reason; thinking live status is “Thinking”; Stop must not leave the live phrase on “Thinking”.

## Findings

Each finding was re-run by the coordinator against the same production modules. Commands are from the adversary worktrees at interrogation HEAD (identical to `main`).

### 1. JSONL `null` / non-object throws out of CLI parsers (uncaught on stdout)

- **Severity:** high
- **Adversary:** protocol fuzz
- **Command:** `cd .worktrees/traces-fuzz && node repro/fuzz-1-malformed.mjs` and `node repro/fuzz-5-confirm.mjs`
- **Output:** `pi.parse("null")` / `codex.parse("null")` → `TypeError: Cannot read properties of null (reading 'type')`; `opencode.parse("null")` → `TypeError: Cannot read properties of null (reading 'sessionID')`. `kit.lines` feeding `pi.parse` throws the same (the `defineCliAgent` stdout callback does not catch).
- **Intent:** A bad JSONL record is skipped. The turn handler must not throw.
- **Cause:** `JSON.parse("null")` is `null`; parsers read `.type` with no object guard; kit/pi-rpc do not catch `parse()`.

### 2. Pi `parse()` fabricates an agent reply from malformed JSONL

- **Severity:** high
- **Adversary:** protocol fuzz
- **Command:** `cd .worktrees/traces-fuzz && node repro/fuzz-1-malformed.mjs`
- **Output:** `pi.parse("{")` / `"not json"` / truncated JSON → `[{ type: "text", text: "<garbage>" }]`. Codex/OpenCode return `[]`.
- **Intent:** Malformed stdout is not agent output. Never fabricate a reply.
- **Cause:** `catch { return [{ type: "text", text: line }] }`.

### 3. Non-string `text` crashes `addMessage` mid-turn

- **Severity:** high
- **Adversary:** protocol fuzz
- **Command:** `cd .worktrees/traces-fuzz && node repro/fuzz-1-malformed.mjs`
- **Output:** `pi.parse('{"type":"text","text":{"nested":"x"}}')` then `addMessage(..., {nested:"x"})` → `TypeError: text.trim is not a function`. Same for OpenCode `part.text`.
- **Intent:** A bad field is ignored, not a thrown turn.
- **Cause:** Adapters accept any truthy `text`; `addMessage` assumes a string.

### 4. ACP / Codex app-server JSON-RPC framing has no 8 MiB cap and does not flush the last line

- **Severity:** high
- **Adversary:** protocol fuzz
- **Command:** `cd .worktrees/traces-fuzz && node repro/fuzz-5-confirm.mjs` and `node repro/fuzz-2-framing.mjs`
- **Output:** `createRpc` write of `JSONL_MAX_LINE+100` bytes with no LF → `invalidCalls=0` (held in `buffer`); LF then delivers the whole 8 388 708-byte record. `kit.lines` on the same payload calls `onDropped` before LF. A complete JSON-RPC line with no trailing LF is never flushed (`notifications=0` until `\n`).
- **Intent:** Shared kit including ACP: drop unterminated records > 8 MiB; flush the last record when the writer stops.
- **Cause:** `createRpc` concatenates stdout into an unbounded string and only splits on `\n`.

### 5. `shrinkLogLine` last resort emits non-JSON

- **Severity:** medium
- **Adversary:** protocol fuzz
- **Command:** `cd .worktrees/traces-fuzz && node repro/fuzz-4-huge-files.mjs`
- **Output:** 32 757-byte JSON with 80×400-char keys → `outLen=4111`, `JSON.parse` → `Unterminated string in JSON at position 4111`, suffix `…[+28661 chars]`.
- **Intent:** A cut line stays valid JSON (drop heavy keys / cut strings). Activity parses JSON.
- **Cause:** After `shrinkValue` still exceeds 8 KB, the function slices the original string.

### 6. Pi (and unpaired) tool results dump file contents into Activity; Codex app-server logs command/MCP payloads

- **Severity:** high
- **Adversary:** protocol fuzz + cross-harness parity (same root: result payloads copied into the Activity row / JSONL)
- **Command:** `cd .worktrees/traces-fuzz && node repro/fuzz-4-huge-files.mjs`; `cd .worktrees/traces-parity && node repro/prove-rest.mjs` and `node repro/drive-fakes.mjs`
- **Output:** Pi read result FormattedLog.body starts with `export const secret = 'PASSWORD'` / `export const api = {}; …[+3006 chars]`. Unpaired TurnItem detail is the same text. ACP canonical result is `"95 lines"`. App-server `execItem` copies `aggregatedOutput` and MCP `result` onto the logged line (`commandOutputInLog: true`).
- **Intent:** Never dump file contents or diffs in the log; summary / line counts / paths only.
- **Cause:** `decodeToolResult` copies `result.content[].text` into `detail`; `execItem` keeps full command/MCP payloads.

### 7. One bad JSONL line makes the whole session log unreadable (and `append` can crash Node 22)

- **Severity:** high
- **Adversary:** persistence
- **Command:** `cd .worktrees/traces-persist && node -e '… createSessionLogs; append NOT-JSON; fresh.read()'` (coordinator re-run) and `node repro/run.mjs`
- **Output:** `CORRUPT_READ_THROW SyntaxError Unexpected token 'N'`; whitespace line `WS_READ_THROW SyntaxError Unexpected end of JSON input`. `void next.finally(...)` re-rejects: `UNHANDLED_REJECTION SyntaxError` (Node 22 `--unhandled-rejections=throw`).
- **Intent:** Server restart reloads session-logs and must not lose the tail. Invalid JSON must not take down ADE.
- **Cause:** `load()` `map(JSON.parse)` with catch only for `ENOENT`; `serialize` leaves a rejecting `finally` promise unhandled.

### 8. Context manifest, permissions, and other `addLog` lines never reach JSONL (boot then deletes them)

- **Severity:** high
- **Adversary:** persistence
- **Command:** `cd .worktrees/traces-persist && node repro/run.mjs` (scenario 11)
- **Output:** `session.logs: ["Context manifest: …"]` and JSONL `['{"type":"heartbeat",…}']`. Mixed migrate: `{ logs: ["Context manifest…"] }` with existing JSONL → `changed=false`, `session.logs` deleted, JSONL unchanged.
- **Intent:** Activity turns start at the Context manifest. The client loads `GET /api/sessions/:id/logs` (JSONL). Permission asked/answered belong in that log.
- **Cause:** `io.ask`, manifest, connector errors, permission answers, and agent switch call `addLog(session)` even when `deps.logs` is set; only `recordLog` appends JSONL. `migrate()` copies only when `entry.next === 1`, then always `delete session.logs`.

### 9. Codex completed reasoning never sets live status “Thinking”; plan/webSearch are mislabeled

- **Severity:** high
- **Adversary:** cross-harness parity
- **Command:** `cd .worktrees/traces-parity && node repro/prove-rest.mjs` and `node repro/drive-fakes.mjs`
- **Output:** Fixture `item.completed` / `type:"reasoning"` → Activity lifecycle “Finished reasoning”, live after that line **“Starting”**. Pi/ACP/OpenCode reasoning → **“Thinking”**. App-server `item.type==="plan"` → TurnItem `tool` / “Finished plan”; `turn/plan/updated` is the only `plan` row. `webSearch` → quiet `tool` named `web_search`, query dropped. Pi `find` / OpenCode `grep` / ACP Grep are `search`.
- **Intent:** Thinking live status is “Thinking”. Plan/todos the harness emits are Activity `plan`. Search kinds match.
- **Cause:** `decodeCodex` treats completed reasoning as a routine marker with no `live`; only `todo_list` is a plan; unknown completed items (including `plan` and `web_search`) are quiet tools.

### 10. Failed tool error text is dropped for OpenCode JSON and Codex exec

- **Severity:** medium
- **Adversary:** cross-harness parity
- **Command:** `cd .worktrees/traces-parity && node repro/compare-fixtures.mjs`
- **Output:** Same failed `cat missing.txt`: Pi/ACP TurnItem `reason` is `ENOENT` / `Exit code 1: cat: missing.txt: …`. OpenCode JSON and Codex exec `reason` is **null** even though the fixture lines contain the error string (`part.state.error`, `aggregated_output`).
- **Intent:** Failed steps carry the outcome the harness emitted.
- **Cause:** Those decoders set `state:"failed"` from status only.

### 11. OpenCode JSON fallback never sets `continues: true` on split chunks

- **Severity:** medium
- **Adversary:** cross-harness parity
- **Command:** `cd .worktrees/traces-parity && node repro/prove-rest.mjs`
- **Output:** Two `{type:"text", part:{text}}` events → two SessionEvents with **no** `continues`. Pi RPC / Codex app-server / ACP set `continues` on the second piece.
- **Intent:** Split chunks grow one reply (`continues: true` after the first piece).
- **Cause:** OpenCode `parse()` emits a fresh `text`/`thinking` event per part and does not use `createReplyStream`.

### 12. Rapid interrupt Send-now overwrites `steerNow`; the earlier message never sends

- **Severity:** high
- **Adversary:** concurrency/lifecycle
- **Command:** `cd .worktrees/traces-lifecycle && node repro/run.mjs` (s1 interrupt spam). Code re-read on `main`: `interruptSteer` assigns `session.steerNow = prompt`.
- **Output:** `last-run.json`: follow-up prompt is only `second-now`; `first-now` is gone from the next turn.
- **Intent:** Each Send now either injects, becomes the next turn, or queues. A user-visible Send now must not vanish.
- **Cause:** A second interrupt Send now clobbers `session.steerNow`.

### 13. Activity live phrase stays “Thinking” after Stop

- **Severity:** medium
- **Adversary:** concurrency/lifecycle
- **Command:** `cd .worktrees/traces-lifecycle && node repro/run.mjs` (s3 Pi thinking hang + Stop)
- **Output:** `status=stopped currentActivity=Thinking`
- **Intent:** After Stop the live phrase must not stay on Thinking.
- **Cause:** `decodeText("Stopped by user…")` is a notice with no `live`; `currentActivity` walks back to the last `thinking_delta`.

### 14. ACP child exit mid-prompt is reported as `unfinished` (abort), not `exit`

- **Severity:** high
- **Adversary:** concurrency/lifecycle
- **Command:** `cd .worktrees/traces-lifecycle && node repro/run.mjs` (s4 ACP exit). Code: `defineAcpAgent` `catch` sets `end = { ok: false, reason: "unfinished" }` and returns it after `await done` without reading the exit code.
- **Output:** `{"acpEnd":{"ok":false,"reason":"unfinished"},"status":"blocked"}` for a child that exited 2/3.
- **Intent:** `unfinished` is ADE abort. A process that exited non-zero is `reason: "exit"`.
- **Cause:** The ACP catch path never maps `exited(child)` onto `TurnEnd`.

### 15. Pi RPC / ACP turns can hang after stdin EOF or ignored SIGTERM; heartbeat ignores abort

- **Severity:** high
- **Adversary:** concurrency/lifecycle
- **Command:** `cd .worktrees/traces-lifecycle && node repro/run.mjs` (s5 stdin close; s10 heartbeat after abort)
- **Output:** stdin close: `status=working busy=true childAlive=true`. Heartbeat: `heartbeatsAfterAbortController.abort=4` while `child.exitCode` is still null. `stopProcess` is SIGTERM only.
- **Intent:** Trace must settle; heartbeat stops when ADE stops the turn; a killed/EOF child must not leave the slot busy.
- **Cause:** `runPiRpcTurn` races only `agent_settled` vs process exit; `startTurnHeartbeat` watches only `exitCode`/`signalCode`; linger after ACP settle SIGTERMs again instead of SIGKILL.

## Dropped

Counts are after coordinator verification. “Dropped” means ran, did not break the restated intent (or the claim was a false positive / scenario timeout in the repro, not production).

| Adversary             | Dropped | Why (summary)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protocol fuzz         | 24      | Framing, CRLF, U+2028, exact 8 MiB cap on `kit.lines`, Pi thinking_delta without start, pairing by callId, unknown types, usage/cost not required, emoji, ANSI not required.                                                                                                                                                                                                                                                                                                                                         |
| Concurrency/lifecycle | 26      | One slot, native steers, queue edit/remove, Stop does not send queue, Stop during ACP permission, Pi crash/quota/silent-error classified, killed child (SIGTERM) settled, SSE missed-offset refetch, 8 concurrent sessions, compaction reset, restart replay, beat.stop() silences when called, failed native steer fallback. SSE buffered bytes with no wrong trace. Session-resume scenario timeout in the repro (not isolated). Duplicate-n across two `createSessionLogs` instances is not production (one ADE). |
| Persistence           | 32      | Concurrent append ordering, pairing/amends/legacy callId, compaction, shrink of Pi `agent_end`, 10k events, 0600/0700, cache eviction, fresh migrate, thinking vs text, SAFE_ID (all illegal ids threw). Unbounded chat messages: long replies are intended; Activity already has the 500-line cap.                                                                                                                                                                                                                  |
| Cross-harness parity  | 14      | Happy-path table rows (OpenCode webfetch→tool, Codex rg via bash→run, …). Usage/cost not a required kind. Pi fixture has no plan events. `FAKE_ACP_NO_MODES`, secret redaction, Stop cancels ACP ask, heartbeat, Pi thinking_delta, classifyFailure — all matched intent.                                                                                                                                                                                                                                            |

## Findings → fix → test

| #   | Finding                                        | Fix                                                                  | Test                                                                          |
| --- | ---------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | JSONL `null` throws                            | `jsonObject()` + `defineCliAgent` try/catch around `parse`           | `src/local/jsonl.test.mjs`, `kit.lifecycle.test.mjs`, adapters parse("null")  |
| 2   | Pi fabricates a reply from garbage             | `pi.parse` returns `[]` on non-object JSON                           | `adapters.test.mjs` Pi malformed                                              |
| 3   | Non-string `text` crashes `addMessage`         | string guards in parsers and `addMessage`                            | `session-turns.test.mjs`                                                      |
| 4   | ACP JSON-RPC unbounded / no flush              | `createRpc` uses `lines()` + `flush` on end                          | `acp.test.mjs` rpc oversized                                                  |
| 5   | `shrinkLogLine` last resort non-JSON           | tiny valid JSON envelope                                             | `session-turns.test.mjs` many keys                                            |
| 6   | Tool results dump file contents                | `decodeToolResult` line counts / first line; `execItem` clips output | `formatLogs.test.mjs`, `activityTurns.test.mjs`, `adapters.test.mjs` execItem |
| 7   | Corrupt JSONL kills load / unhandled rejection | per-line parse catch; `serialize` `.catch()`                         | `session-logs.test.mjs`                                                       |
| 8   | `addLog` never reaches JSONL                   | `recordLog` at manifest/permission/switch; leftover migrate          | `session-logs.test.mjs` leftover                                              |
| 9   | Codex reasoning/plan/web_search                | `decodeCodex` live Thinking; plan; fetch+query                       | `formatLogs.test.mjs`, `activityConformance.test.mjs`                         |
| 10  | Failed tool error dropped                      | OpenCode/Codex `reason` on failed calls                              | `formatLogs.test.mjs`, conformance reasons                                    |
| 11  | OpenCode no `continues`                        | `createReplyStream` in OpenCode `parse`                              | `adapters.test.mjs`                                                           |
| 12  | interruptSteer clobbers `steerNow`             | queue the later Send now                                             | `session-turns.delivery.test.mjs`                                             |
| 13  | Stop leaves Thinking                           | `decodeText` live `"Stopped"`                                        | `formatLogs.test.mjs`                                                         |
| 14  | ACP exit reported unfinished                   | map child exit onto `TurnEnd`                                        | `kit.lifecycle.test.mjs`                                                      |
| 15  | Hang / heartbeat after abort                   | heartbeat honors AbortSignal; `lingerThenKill` SIGKILL               | `kit.lifecycle.test.mjs`, Pi RPC + ACP close                                  |

Replay: `node scripts/stress-traces.mjs`. UI: `src/components/ade/agent-traces.integration.test.mjs` and `node scripts/playwright-traces.mjs`. Scratch lives under gitignored `test-tmp/`; screenshots default to gitignored `artifacts/` (`ADE_TRACE_ARTIFACTS` overrides).

## Verification (phase 2)

All 15 findings were fixed at the production modules named in the table. Repros are now tests (or `scripts/stress-traces.mjs` scenarios). Playwright drove the Activity pane for the top five UI-visible findings and a throwaway ADE on `PORT=0`.

| Check | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `npm run lint` | 0 errors (57 pre-existing warnings) |
| `npm run build` | pass |
| `npm run token-audit` | 0 errors |
| `npm test` | 1101 pass, 0 fail, 44 skipped |
| `npm run desktop:check` | 207 pass, 0 fail |
| `node scripts/stress-traces.mjs` | all scenarios passed |
| Playwright screenshots | `agent-traces-pi-read-no-secrets.png` (Read 1 file, no secrets), `agent-traces-codex-thinking.png` (live Thinking), `agent-traces-stop-clears-thinking.png` (live Stopped), `agent-traces-opencode-failed-reason.png` (Command failed / missing.txt), `agent-traces-codex-plan-websearch.png` (Looked something up), `agent-traces-ade-home.png` |

Install/update code (PR #5) was not edited. Live `~/.ade` was not used. Nothing bound 3100.
