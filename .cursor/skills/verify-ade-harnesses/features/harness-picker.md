# Harness picker install and update

The composer agent chip opens a dialog where every built-in (Codex, Claude Code, OpenCode, Pi) can be installed when missing or updated from its detected source. A source label sits under Update (`via npm`, `self-update`, `via Homebrew`, `via npm (user install)`). Built-ins never show a dead-end "ADE cannot tell" message.

## Sub-features

- `picker-open` opens the agent picker from the composer chip.
- `picker-update` runs Update for an installed harness and streams the job until succeeded.
- `picker-install` runs Install when the CLI is missing.
- `picker-source` shows the detected updater under the Update control.
- `picker-check` runs Check for updates.

## How to get to it (user POV)

- Open a project at `/p/p-demo/conversations`.
- Choose the **Choose agent** chip on the composer.
- Or open **Agents settings** (top bar gear) and use Install / Update on a card.

## Driving it with Playwright

Preconditions:

- Doctor passed.
- For Update: the harness binary is an **old** version on the sandbox PATH (`$HOME/.npm-global/bin`).
- For Install: that binary is absent from PATH.
- `control` here means `node .cursor/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs`.

- **Open picker.** Go to `/p/p-demo/conversations`. Click `getByTestId('choose-agent')`. `getByTestId('agent-picker')` is visible.
- **Confirm source.** For an updatable row, `getByTestId('install-source-<id>')` matches `/via npm|self-update|via Homebrew|via mise|via npm \(user install\)/`.
- **Update.** Click `getByTestId('harness-update-<id>')`. `getByTestId('harness-dialog')` shows `getByTestId('harness-command')`. Screenshot `evidence/harness-picker/<id>-update-command.png`. Click `getByTestId('harness-run')`. Wait until `getByTestId('harness-status')` contains `succeeded` (installs can take minutes). Screenshot `evidence/harness-picker/<id>-update-done.png`.
- **Confirm binary.** On the sandbox PATH, `<bin> --version` is a **newer** string than before the click. Record both in `evidence/prove-harness.json`.
- **Install from missing.** Remove `$HOME/.npm-global/bin/<bin>`. `GET /api/agents` until `installed` is false. Reload, open picker, click `getByTestId('harness-install-<id>')`, Run, wait `succeeded`. `<bin> --version` exits 0. Screenshot `evidence/harness-picker/<id>-install-done.png`.
- **Every built-in.** Repeat Update and Install for `codex`, `claude`, `opencode`, and `pi`. Do not stop at one row.

## Gotchas

- Probe cache: after deleting a binary, `GET /api/agents` (not bootstrap) forces a new probe.
- Arch `/usr` npm prefix is not writable. ADE rewrites to `$HOME/.npm-global`. Assert that prefix in `harness-command`.
- `PORT=3100` is the operator's ADE. Doctor must reject it.
- Homebrew, winget, scoop, pacman/AUR, and mise are **argv-only** on this Linux VM unless those tools exist. Do not claim them live.
