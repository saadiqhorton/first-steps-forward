# Thinking stream and heartbeat

Reasoning arrives as messages with `kind: "thinking"` (collapsible **Show thinking** / **Hide thinking**, live label **Thinking**). While the child is silent, adapters emit `{ type: "heartbeat", idleMs }`, which `currentActivity` surfaces as **Still working** on `turn-activity`.

## Sub-features

- `thinking-live` shows the Thinking shimmer while a thought is streaming.
- `thinking-toggle` expands and collapses the thought body.
- `heartbeat-live` keeps turn-activity on Still working when logs contain a heartbeat and no newer activity.

## How to get to it (user POV)

- Open a working session thread (`/p/<projectId>/conversations/<sessionId>`).
- Thoughts render as a left-bordered block, not as the assistant reply.
- The live line under the thread is the current activity (including Still working).

## Driving it with Playwright

Preconditions:

- Doctor passed.
- A turn that emits thinking (Pi RPC `message_*` / ACP `agent_thought_chunk`) or a heartbeat. The fake ACP helper can be pointed at a thinking scenario. A provider-backed turn that never starts is `verified-unreachable`.

- **See thinking.** Wait for `getByTestId('thinking-block')`. While streaming, it contains **Thinking**. Screenshot `evidence/thinking-and-heartbeat/thinking-live.png`.
- **Toggle.** Click **Hide thinking**, then **Show thinking**. The thought text is in `CollapsibleContent`.
- **Heartbeat.** With a silent child for `heartbeatMs` (15s in `startTurnHeartbeat`), `getByTestId('turn-activity')` contains **Still working**. Screenshot `evidence/thinking-and-heartbeat/heartbeat.png`.

## Gotchas

- Heartbeat is a log line, not a chat message. Do not look for "heartbeat" in the thread.
- Thinking is never the reply; the assistant bubble is a separate message without `thinking-block`.
