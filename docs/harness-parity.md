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

Grok and Muse have adapter modules but are not auto-registered (`*.adapter.mjs` / `muse-draft.mjs`, not `*.agent.mjs`). They are out of the picker until ADE can represent their install/auth. Grok already has an npm harness (`@xai-official/grok`); Muse is a user-managed platform binary with no npm installer, so ADE must not invent one.

## Install and update (harness picker)

T3 treats a provider as installed when its binary is on `PATH`. ADE used to require a successful `--version` as well, so a present but fussy CLI looked missing; Install then 409'd because detection still saw it. Installed now means `which` finds the bin. `--version` only fills the version chip.

npm global shims often land in a directory ADE's process did not have on `PATH`. After install/update (and before every probe) ADE prepends `npm bin -g` when that path is a real prefix (`…/lib/node_modules` → `…/bin`, never a probe stub like `$HOME/npm-root`). The picker then GET `/api/agents` so the row refreshes instead of waiting on the 60s bootstrap poll.

Install argv comes from each adapter's current vendor docs. `npmHarnessCommand` passes `--ignore-scripts=false` unless the adapter sets `npmScripts: false` (Pi). A user-level `ignore-scripts=true` npmrc otherwise yields a dead Codex/Claude/OpenCode binary.

| Harness | Detect | Install | Update | Notes |
| --- | --- | --- | --- | --- |
| Codex | `codex` on PATH; npm / brew cask `codex` / mise | `npm i -g --ignore-scripts=false @openai/codex` | same `@latest`, or `brew upgrade --cask codex`, or `mise upgrade --global --no-prune codex` | |
| OpenCode | `opencode` on PATH; npm `@opencode/cli` **or** legacy `opencode-ai`; brew `opencode` or `anomalyco/tap/opencode-v2` | `npm i -g --ignore-scripts=false @opencode/cli` | updates the **detected** package (`opencode-ai@latest` for a 1.x tree) | ADE used to install/update the 1.x name only |
| Pi | `pi` on PATH; npm / brew formula `pi-coding-agent` | `npm i -g --ignore-scripts @earendil-works/pi-coding-agent` | same `@latest` | scripts stay off per Pi docs |
| Claude Code | `claude` on PATH; npm / brew cask `claude-code` | `npm i -g --ignore-scripts=false @anthropic-ai/claude-code` | same `@latest`; `selfUpdates` skips ADE update when install method is `other` | ACP bridge `claude-agent-acp` is a local `~/.ade/acp` prefix install, not the picker |
| Grok / Muse | not in the picker | Grok: npm `@xai-official/grok` when registered; Muse: no ADE installer | — | |

## Pi (`pi -p --mode json`)

T3 drives Pi over **RPC** (`--mode rpc`): mid-turn steering, compact, and approvals. ADE uses the documented **print/JSON** path (`-p --mode json`) so one process is one turn. That is a valid Pi mode; it is not T3's RPC session.

**Most likely cause of “stopped responding” mid-turn:** Pi's providers often emit `thinking_delta` **without** `thinking_start`. ADE used to drop every `thinking_*` line from the 500-line Activity log and ignore `thinking_delta` in `parse()`, so the chat stayed on “Starting” through long thinking. The child was alive; the UI was not. Fixture: `src/lib/ade/fixtures/activity/pi.ndjson` line 4.

Fixed:

- Parse `thinking_start` / `thinking_delta` / `thinking_end` (delta without start still streams).
- Keep the first thinking/text marker in the Activity log so live status reads “Thinking”.
- Stream errors on `message_update` as non-fatal `{ type: "error" }`.
- `agent_end` with `stopReason: "error"` stays fatal (JSON mode exits 0 on failed replies).
- `agent_settled.aborted` is a notice, not a reported failure (Stop produces it too).
- Compaction events keep the live status moving.

Not ported (by design): Pi RPC steering, mid-turn compact commands, interactive approvals. JSON mode uses `--tools` allowlists. Owner should still try a long-thinking Pi turn and Stop.

CI: fixture-driven (`adapters.test.mjs`, `streaming.test.mjs`, `kit.lifecycle.test.mjs`). No real `pi` credentials.

## Codex (`codex app-server`, fallback `codex exec --json`)

T3 streams `item/reasoning/textDelta` and summaries. ADE's app-server path now does the same, plus completed reasoning. Exec fallback is still non-streaming for the reply; it now surfaces completed `item.completed` reasoning as thinking, and the shared heartbeat covers silent gaps. App-server remaining gaps: T3's richer thread/sub-agent UI; ADE still ignores other threads (by design).

CI: fake app-server in `streaming.test.mjs`; exec parse fixtures. A live Codex login is not required.

## OpenCode (`opencode acp` on 2.x, else `opencode run --format json`)

T3's v2 path is ACP `session.reasoning.delta`. ADE's ACP path now forwards `agent_thought_chunk`. The JSON fallback maps `part.type === "reasoning"` to thinking and keeps the first reasoning/text line in the Activity log. `opencode run` still auto-rejects permissions (stderr notice); that is unchanged and honest.

CI: ACP fake server + JSON parse fixtures. No OpenCode account in CI.

## Claude Code (ACP via `claude-agent-acp`)

T3 and ADE both speak ACP. ADE now streams `agent_thought_chunk` into thinking messages and logs a thinking marker for live status. Heartbeat covers thought that never arrives as chunks. Permission prompts, resume/load, and mode mapping were already in place.

CI: `acp.test.mjs` fake agent (including thought chunks). The real `claude` binary is not invoked for these paths.

## What CI cannot exercise

- A real model thinking for minutes (heartbeat + thinking UI need a live CLI).
- Provider quota / auth screens that only the real CLI prints.
- Pi RPC-only features (steering, compact-on-demand).
- Grok/Muse until they are registered as `.agent.mjs` adapters.
