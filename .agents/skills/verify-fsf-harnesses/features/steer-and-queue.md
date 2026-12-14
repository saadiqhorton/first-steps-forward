# Steer and queue mid-turn

While a session is working, the composer splits into **Send now** and **Send later**. Send now steers the live turn (native RPC/ACP) or interrupts and resends. Send later appends **Waiting to send** until the turn finishes. Pi uses native steer (`pi --mode rpc`). Codex uses `turn/steer`. ACP uses `_session/steering` when advertised.

## Sub-features

- `steer-now` sends a follow-up into the running turn.
- `queue-later` parks a follow-up under Waiting to send.
- `queue-edit` edits or removes a waiting item before it fires.

## How to get to it (user POV)

- Start a task from `/p/p-demo/conversations` so a session is **Working**.
- Type in the composer. **Send now** and **Send later** replace the send arrow.
- Queued items appear above the composer as **Waiting to send**.

## Driving it with Playwright

Preconditions:

- Doctor passed.
- A harness that can start a turn without provider auth is on PATH (the fake ACP helper, or Pi with a stub). A live Codex/Claude turn that dies on missing credentials is `verified-unreachable` for this feature until a stub is used — say that, do not fake the session through `workspace.json` writes.

- **Start a working turn.** Submit a new task. Wait for `getByTestId('turn-activity')`.
- **Queue.** Type `wait until done`, click `getByTestId('send-later')`. `getByTestId('queued-messages')` contains that text. Screenshot `evidence/steer-and-queue/queued.png`.
- **Steer.** Type `change course`, click `getByTestId('send-now')`. The queue is unchanged; the thread shows the steer as a user message. Screenshot `evidence/steer-and-queue/steered.png`.

## Gotchas

- `steerMode === "none"` hides Send now. Assert the copy under the composer instead of forcing a click.
- Do not inject `queuedMessages` through the workspace file as the only proof.
