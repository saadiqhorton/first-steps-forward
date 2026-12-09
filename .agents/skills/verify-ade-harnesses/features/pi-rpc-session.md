# Pi RPC session

Pi runs as `pi --mode rpc`: JSONL commands on stdin, events on stdout (`src/local/adapters/pi-rpc.mjs`). ADE drives one process per turn. **Send now** calls Pi's steer; it does not spawn a second process. Abort clears Pi's harness queue then aborts.

## Sub-features

- `pi-rpc-turn` starts a Pi session from the picker with Pi selected.
- `pi-rpc-steer` Send now steers the same RPC process.
- `pi-rpc-abort` Stop ends the turn without a leftover child.

## How to get to it (user POV)

- Choose **Pi** in the agent picker.
- Start a task. Pi uses `/login` in its own TUI for credentials; ADE does not collect them.
- During a working turn, Send now joins the step (native steer copy).

## Driving it with Playwright

Preconditions:

- Doctor passed.
- `pi` on the sandbox PATH (`$HOME/.npm-global/bin/pi`). A turn that requires a provider key and exits immediately is `verified-unreachable` unless a recorded RPC stub is used. Unit coverage for the protocol is `src/local/harness-steer.test.mjs` (Pi RPC steers the running turn and does not start another process).

- **Select Pi.** Open picker, click `getByTestId('agent-row-pi')`.
- **Start.** Submit a task. If the session is working, `getByTestId('turn-activity')` is visible. Screenshot `evidence/pi-rpc-session/working.png`.
- **Steer.** Send now with a follow-up. One `pi` child (not two) from the session process list. Screenshot `evidence/pi-rpc-session/steered.png`.

## Gotchas

- Pi's documented npm install uses `--ignore-scripts`. ADE's official installer matches that.
- Native layout is `~/.pi/bin` / `~/.pi/agent`; that path is `self-update` (`pi update`), not npm.
- Do not treat a missing `PI_API_KEY` crash as a passing RPC session.
