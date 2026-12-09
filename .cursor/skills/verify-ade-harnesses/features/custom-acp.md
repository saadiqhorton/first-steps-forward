# Custom ACP add, validate, install, update

A user adds a local ACP command from Agents & accounts. ADE handshakes `initialize` (15s). Optional install / update / version argv rows override detection. Missing custom harnesses Install with that argv; unknown source without argv is the only manual dead-end.

## Sub-features

- `acp-add` opens Add ACP harness and saves after a successful handshake.
- `acp-validate` shows Checking the handshake, then Harness saved or a named failure.
- `acp-install` runs the install argv when the command is missing.
- `acp-update` runs the update argv from the picker.

## How to get to it (user POV)

- Top bar **Agents settings**.
- **Add ACP harness** under Custom ACP.
- After save, the harness is in the picker next to built-ins.

## Driving it with Playwright

Preconditions:

- Doctor passed.
- A tiny ACP executable exists (prove-harness writes `ade-tiny-acp` v1.0.0 into `$HOME/.npm-global/bin` from a local tarball).

- **Open dialog.** Click Agents settings, then `getByTestId('add-acp-harness')`. `getByTestId('custom-acp-form')` is visible.
- **Fill.** `getByLabel('Name')` → `Tiny ACP`. `getByLabel('Command')` → `ade-tiny-acp`. `getByLabel('Install command 1')` → `npm`, then argument rows `install`, `-g`, `--prefix`, `$HOME/.npm-global`, `<v1-or-v2.tgz>`. Same for Update command pointing at the v2 tarball.
- **Save.** Click **Add harness**. Wait for heading **Harness saved** (or `data-state=saved`). Screenshot `evidence/custom-acp/saved.png`.
- **Update.** Open picker, click `harness-update-<id>` (id starts with `custom-`), Run, wait succeeded. `ade-tiny-acp --version` is `2.0.0`. Screenshot `evidence/custom-acp/update-done.png`.
- **Install from missing.** Remove the bin, `GET /api/agents` until that row is not installed, Install from the picker, confirm `--version` works. Screenshot `evidence/custom-acp/install-done.png`.

## Gotchas

- Handshake needs a process that answers ACP `initialize` with protocol version 1. A random `--version` binary fails as `handshake` / `timeout`.
- Argv is one item per row. Do not paste a shell line into Command.
- Custom without install/update argv and method `other` is the only manual message. Built-ins never take that path.
