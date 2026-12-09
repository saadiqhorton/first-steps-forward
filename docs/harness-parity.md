# Agent harness parity

ADE drives Codex, OpenCode, Claude Code, and Pi through adapters under `src/local/adapters/`. T3 Code (https://github.com/pingdotgg/t3code, MIT) is the reference for how a mature app should spawn those CLIs, decode streams, show thinking, surface errors, and cancel. This note is the audit: what T3 handles, what ADE does, and which gaps still matter.

T3's license was checked before this work. No T3 adapter source was copied. See `THIRD_PARTY_NOTICES.md`.

## Shared kit (every JSONL CLI)

| Concern | T3 | ADE now | Gap that still matters |
| --- | --- | --- | --- |
| Spawn | argv arrays, no shell | `spawnCommand` / `io.spawn` argv | none |
| JSONL framing | LF only; drop oversized records | `lines()` in `kit.mjs` (LF only, 8 MiB drop) | none for hang/drop |
| Heartbeat while child silent | live “still working” | `{type:"heartbeat"}` every 15s → “Still working” | ACP uses the same helper |
| Abort / cancel | interrupt + unfinished, not a CLI failure | `signal.aborted` → `{ ok: false, reason: "unfinished" }`; session-turns SIGTERMs the child | none |
| Streamed reasoning | first-class thinking events | `SessionEvent` `thinking`; chat `Message.kind: "thinking"` | none |
| Honest errors | quota / auth / model_not_found | `classifyFailure` + adapter `error` / `fatal` | per-harness coverage below |
| Activity log | tool steps survive token streams | `keepLog` keeps the first thinking/text marker | none for Pi/OpenCode JSONL |

Grok and Muse have adapter modules but are not auto-registered (`*.adapter.mjs` / `muse-draft.mjs`, not `*.agent.mjs`). They are out of the picker until ADE can represent their install/auth.

## Pi (`pi --mode rpc`)

T3 drives Pi over **RPC** (`--mode rpc`): mid-turn steering, compact, and approvals. ADE now uses that same documented RPC path so one process is still one ADE turn (`prompt` … wait for `agent_settled`), but a running turn can take a `steer` command. ADE-owned follow-ups stay in ADE's queue (visible, editable, removable) rather than Pi's `follow_up`, so Stop while messages wait does not send them. Stop sends `clear_queue` then `abort` (Pi would otherwise continue queued harness follow-ups). RPC rejects `@file` argv; images go on the prompt/steer command.

**Most likely cause of “stopped responding” mid-turn:** Pi's providers often emit `thinking_delta` **without** `thinking_start`. ADE used to drop every `thinking_*` line from the 500-line Activity log and ignore `thinking_delta` in `parse()`, so the chat stayed on “Starting” through long thinking. The child was alive; the UI was not. Fixture: `src/lib/ade/fixtures/activity/pi.ndjson` line 4.

Fixed:

- Parse `thinking_start` / `thinking_delta` / `thinking_end` (delta without start still streams).
- Keep the first thinking/text marker in the Activity log so live status reads “Thinking”.
- Stream errors on `message_update` as non-fatal `{ type: "error" }`.
- `agent_end` with `stopReason: "error"` stays fatal.
- `agent_settled.aborted` is a notice, not a reported failure (Stop produces it too).
- Compaction events keep the live status moving.
- Native mid-turn `steer` over RPC; composer copy says so.

Not ported (by design): Pi mid-turn compact commands, interactive approvals. `--tools` allowlists still sandbox the run. Owner should try Send now during a long Pi turn, and edit/remove a waiting follow-up.

CI: fixture-driven (`adapters.test.mjs`, `streaming.test.mjs`, `harness-steer.test.mjs`, `kit.lifecycle.test.mjs`). No real `pi` credentials.

## Codex (`codex app-server`, fallback `codex exec --json`)

T3 streams `item/reasoning/textDelta` and summaries. ADE's app-server path now does the same, plus completed reasoning, and **native steer** via `turn/steer` (`expectedTurnId`). Exec fallback cannot inject mid-turn: Send now stops the run and sends the message next (composer copy says so). App-server remaining gaps: T3's richer thread/sub-agent UI; ADE still ignores other threads (by design).

CI: fake app-server in `streaming.test.mjs` and `harness-steer.test.mjs`; exec parse fixtures. A live Codex login is not required.

## OpenCode (`opencode acp` on 2.x, else `opencode run --format json`)

T3's v2 path is ACP `session.reasoning.delta`. ADE's ACP path now forwards `agent_thought_chunk` and, when initialize advertises `_meta.steering.supported`, steers with `_session/steering` (`idleBehavior: promptRequired`). The JSON `opencode run` fallback cannot inject: Send now is interrupt-and-resend. `opencode run` still auto-rejects permissions (stderr notice); that is unchanged and honest.

CI: ACP fake server + JSON parse fixtures + `harness-steer.test.mjs`. No OpenCode account in CI.

## Claude Code (ACP via `claude-agent-acp`)

T3 and ADE both speak ACP. ADE now streams `agent_thought_chunk` into thinking messages and logs a thinking marker for live status. Heartbeat covers thought that never arrives as chunks. Permission prompts, resume/load, and mode mapping were already in place. Mid-turn steer uses `_session/steering` when the bridge advertises it; otherwise ADE stops the turn and sends the message next. Custom ACP harnesses share this path.

CI: `acp.test.mjs` fake agent (including thought chunks and steering). The real `claude` binary is not invoked for these paths.

## Queue (every harness)

Waiting follow-ups are ADE-owned: visible, editable, and removable until the current turn finishes. Stop while messages are queued does not send them. The composer explains native vs interrupt vs queue-only using the live bind for this turn, not a pretend capability.

## What CI cannot exercise

- A real model thinking for minutes (heartbeat + thinking UI need a live CLI).
- Provider quota / auth screens that only the real CLI prints.
- A live `_session/steering` or Codex `turn/steer` against a signed-in CLI (fixtures cover the wire).
- Grok/Muse until they are registered as `.agent.mjs` adapters.
