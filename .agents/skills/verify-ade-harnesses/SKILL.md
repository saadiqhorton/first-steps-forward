---
name: verify-ade-harnesses
description: Drive a throwaway ADE instance to prove each coding harness (Codex, Claude Code, OpenCode, Pi, other built-ins, custom ACP) can be installed, updated, chatted with, steered, and queued, plus thinking streaming and the Pi RPC session. Use before claiming harness install/update/chat work in the web UI or ADE Desktop.
---

# Verify ADE harnesses

Project-local control skill for every coding agent (Codex, Claude Code, OpenCode, Pi, Cursor, and others). Canonical copy: `.agents/skills/verify-ade-harnesses/`. Identical real-file mirror: `.cursor/skills/verify-ade-harnesses/` (not a symlink). Read this file, then the matching file under `features/`. Drive the real app. Do not call ADE store setters, test-only endpoints, or `ade-local.mjs` internals as a substitute for the UI.

Repo root is the working directory for every command below. Invoke helpers from the canonical path.

## Launch

Production UI + local API, isolated from the operator's `~/.ade`. Default port `3100` is the live ADE bind — verification **must** use another port (`PORT=0` lets the kernel pick).

Needs `npm run build` first so `scripts/start-local.mjs` can serve `.output/public`.

```sh
node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs launch
```

What that does:

1. Creates `test-tmp/verify-ade-harnesses/home` and sets `HOME` and `USERPROFILE` to it (never the real home). ADE data lands in `test-tmp/verify-ade-harnesses/home/.ade`.
2. Seeds a git project at `$HOME/demo` (`p-demo`) and writes `workspace.json`.
3. Restricts `PATH` to sandbox bins (`$HOME/.npm-global/bin`, `$HOME/.local/bin`, `$HOME/.bun/bin`, Node's bin) plus the host system bin dirs that exist.
4. Spawns `node scripts/start-local.mjs` with `PORT=0`.
5. Waits for stdout `ADE is listening on http://127.0.0.1:<port>` (`src/local/launch.mjs`). Ready means that line **and** `GET /api/hello` returning `{ ade: true }`.
6. Writes `test-tmp/verify-ade-harnesses/run.json` (`pid`, `url`, `home`, `port`, `evidenceDir`).

Teardown: `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs cleanup`.

Desktop: `desktop/main/index.ts` calls `applyHarnessPath({ login: true })` in `app.whenReady` before LocalAde starts, so Hyprland/uwsm sessions pick up `~/.local/bin` and `~/.bun/bin`. Desktop is not this helper's launch target; prove PATH there with `ADE_DESKTOP_LOCAL_PORT` not `3100` and `ADE_DESKTOP_USER_DATA` under `test-tmp/`.

## Doctor

```sh
node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs doctor
```

Checks, then prints JSON:

- `run.json` exists; `pid` is alive (`process.kill(pid, 0)`).
- `port` is not `3100`.
- `home` is under `<repo>/test-tmp/verify-ade-harnesses/` and is not `os.homedir()` of this shell.
- `GET {url}/api/hello` → `ade: true` and `version` equals `package.json` `version`.
- On Linux, if `/proc/<pid>/environ` is readable, it contains `HOME=<sandbox>`.

If doctor fails, launch a new instance. Never drive a foreign ADE.

## Drive

Playwright (`playwright-core`) against Chrome (`ADE_TEST_CHROMIUM`, then common Chrome/Chromium paths on this OS). Prefer roles, accessible names, and `data-testid`.

```sh
node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs drive harness-picker
node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs prove-harness
```

Stable handles:

| Surface          | Handle                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| Top bar agents   | `getByRole('button', { name: 'Agents settings' })`                                                  |
| Agents panel     | `getByTestId('agents-panel')`, heading `Agents & accounts`                                          |
| Choose agent     | `getByTestId('choose-agent')`                                                                       |
| Picker           | `getByRole('dialog', { name: 'Agent picker' })` / `getByTestId('agent-picker')`                     |
| Row              | `getByTestId('agent-row-<id>')` (`codex`, `claude`, `opencode`, `pi`, `custom-tiny-acp`)            |
| Update / Install | `getByTestId('harness-update-<id>')` / `getByTestId('harness-install-<id>')`                        |
| Source label     | `getByTestId('install-source-<id>')`                                                                |
| Job dialog       | `harness-dialog`, `harness-command`, `harness-run`, `harness-output`, `harness-status`              |
| Add ACP          | `getByTestId('add-acp-harness')`                                                                    |
| ACP form         | `getByTestId('custom-acp-form')`; labels `Name`, `Command`; `Install command 1`, `Update command 1` |
| Send now / later | `getByTestId('send-now')`, `getByTestId('send-later')`                                              |
| Queue            | `getByTestId('queued-messages')`                                                                    |
| Thinking         | `getByTestId('thinking-block')`                                                                     |
| Live turn        | `getByTestId('turn-activity')`                                                                      |

Routes: `/p/p-demo/conversations` (picker, new task), `/p/p-demo/conversations/<sessionId>` (steer, queue, thinking).

## Evidence

`test-tmp/verify-ade-harnesses/evidence/` (under gitignored `test-tmp/`, **not** deleted by cleanup). Optional extra copy: set `ADE_VERIFY_ARTIFACTS` to a directory.

Proof standards:

- Drive the real user path (picker Update / Install, Add ACP harness, composer Send). Do not treat `POST /api/agents/:id/update` as UI proof.
- Capture the action (dialog command) and the resulting state (Status: succeeded, version in the picker).
- Install/update side effect: resolve `<bin>` on the sandbox PATH and run `<bin> --version` before and after. UI success without that check is not proof.
- Chat/steer/queue: a real user message in the thread. If the harness exits on missing provider credentials, the row is `needs credentials, not live-tested` — never omit the row.
- Mock only at a real boundary (no Homebrew/winget/scoop/pacman/mise on this VM → argv tests with fake binaries).

## Cleanup

```sh
node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs cleanup
```

`SIGTERM` then `SIGKILL` the PID in `run.json` (process group if detached). Never kill by name. Removes `test-tmp/verify-ade-harnesses/home` only. Leaves `evidence/`. After cleanup, that evidence directory must still list the screenshots.

## Helpers

Executable: `.agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs`

| Invocation                                                                                  | Role                                                                                             |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs launch`              | Start isolated ADE                                                                               |
| `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs doctor`              | Read-only instance check                                                                         |
| `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs drive <feature-id>`  | Playwright one mapped feature                                                                    |
| `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs prove-harness`       | Live Update + Install for every built-in and custom ACP; chat/steer/queue when credentials exist |
| `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs prove-custom-update` | Re-run only the custom ACP picker Update after a harness-status fix                              |
| `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs cleanup`             | Kill launched PID, keep evidence                                                                 |
