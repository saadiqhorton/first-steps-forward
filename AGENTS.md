<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

# AGENTS.md

Standing rules for any coding agent working in this repository. Follow them on every change. Do not wait to be reminded. Prefer making a mistake easy to catch, contained, and cheap to undo over writing a longer prompt.

If a rule here conflicts with a direct request from the human, stop and ask before doing the dangerous part.

## 1. Spell out dangerous actions

Never do the following unless the human explicitly asked for that exact action in this turn, and even then confirm first if the action cannot be undone:

- Do not read, write, move, delete, or overwrite live application data, production databases, user vaults, or real user files. Work only on sandbox or fixture copies.
- Do not kill processes by name, restart shared services, or change production infrastructure.
- Do not run destructive git commands (push --force, reset --hard, hook-skipping commits, rewrite of published history) unless the human asked for that exact command and understands what it will overwrite.
- Do not commit secrets, credentials, or personal data. Do not log them. Do not put them in chat.
- Do not weaken, skip, or delete a test, lint rule, or CI check to make a change look green.

### Live data you must never touch

- `~/.fsf/` — `workspace.json`, `session-logs/`, `sessions/`, `attachments/`, `remote-token`, browser profiles, ACP installs under `acp/`, tools, skills, and model-listing cache.
- Other projects registered in FSF's workspace (real user repos FSF points at). Do not edit, move, or clean them up via FSF APIs or opportunistic scripts unless the human named that path for this task. Editing this FSF repository itself is normal work.
- Agent CLI credential stores outside this repository (Codex, OpenCode, Claude Code, Pi auth files and OS keychains).

### Processes or services you must never kill

- A running FSF instance the human is using (default port `3100`), its Chrome headless/headed browser, active agent CLI turns, or FSF-managed project dev servers — unless the human asked to stop that exact thing this turn.

### Other hard never-rules

- Build agent and tool command lines as argument arrays through existing spawn helpers; do not shell-interpolate argv.
- Keep Codex sandbox and OpenCode defaults honest: do not pass Codex sandbox-bypass flags, OpenCode `--auto`, or invented approval-bypass flags.
- Keep published git history intact for Lovable (no force push; no rebase/amend/squash of already-pushed commits) unless the human asked for that exact action and understands the overwrite.
- Do not run `npm publish` or otherwise release `@dezignerdrugz/first-steps-forward` unless the human explicitly asked.
- Before any test or script imports `fsf-local` (or otherwise resolves FSF's data dir via `os.homedir()`), set `HOME` and `USERPROFILE` to a temp directory — never the real `~/.fsf`.

Before you edit, list what the change can affect: files, APIs, data, tests, docs, and user-visible behavior. After you edit, check that list again and say what you verified.

## FSF invariants

1. **Honesty:** Surface real CLI/API failures (quota, auth, `model_not_found`, and similar). Never substitute simulated success, fake diffs, or fabricated agent output.
2. **Isolation:** Use sandbox, fixture, or generated copies. Remap `HOME`/`USERPROFILE` before importing the local service. Do not point migrators, debug scripts, or ad-hoc tools at live `~/.fsf`.
3. **Spawn:** Start child processes with argv arrays via existing spawn helpers.
4. **One FSF bind:** Default port `3100` is shared by `npm run dev` and installed `fsf`. Do not start a second listener without an explicit alternate port.
5. **Pointers:** Local service changes live under `src/local/` (`fsf-local.mjs`, `routes/`, area modules). CLI adapters live under `src/local/adapters/`. Product and safety detail on demand: `README.md`, `docs/`. Harness install/update/chat proof: `.agents/skills/verify-fsf-harnesses/`. Design-token drift proof: `.agents/skills/verify-fsf-design-system/`. Self-update / Customize restart handoff: `.agents/skills/verify-fsf-self-update-handoff/`. Concise PR bodies: `.agents/skills/concise-pr-description/`.

## 2. Automate recurring corrections

If the same review comment, failed check, or agent mistake shows up more than once, do not keep warning about it in prose. Add a lint rule, type check, unit test, or CI step that fails automatically. Prefer a check the agent cannot ignore over another sentence in this file.

### Rule → enforcer

| Rule                                                                                                                                                                                                                                                          | Enforcer                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do not attach empty `'error'` listeners (inline or named empty functions); use `handleStreamErrors(emitter, { onError })` (`src/local/peer-gone-errors.mjs`) — peer-gone codes only; `onError` is required. Pi RPC `failStdin` uses shared `isPeerGoneError`. | `fsf/no-empty-error-listener` via `npm run lint`; behavior: `src/local/peer-gone-errors.test.mjs`                                                             |
| Do not synthesize child stdio failures with `stdin`/`stdout`/`stderr`.emit(`'error'`) in tests; use a real piped child.                                                                                                                                       | `fsf/no-synthetic-stdio-error` via `npm run lint`; fixture: `src/local/piped-child.test-helper.mjs`; behavior: `pi-rpc.interrupt-stdin-epipe` / harness-steer |
| Name `scripts/` runners and npm script keys after WHAT they check, not HOW (`verify-formal` / `verify:*` rejected in PR #11).                                                                                                                                 | `scripts/name-after-what.test.mjs` via `npm test`                                                                                                             |
| PR bodies follow `.agents/skills/concise-pr-description/`. Docs/deps/chore escape only via `<!-- concise-pr-description: kind=… -->` or `…: no-evidence -->` in the body.                                                  | CI job `PR description` runs `check-pr-body.sh` with `PR_BODY` env (FAIL blocks, WARN ok); `src/local/ci-workflow.test.mjs` + `concise-pr-body.test.mjs`      |
| Do not merge a PR that hid earlier test failures by re-running the same commit until green. Same-SHA later green blocks unless ledgered; a real fix on a later commit clears only with `<!-- earlier-failure-fixed: <test> @ <sha> -->` (sha on this PR after the failing commit). Ledger known flakes in `ci/flake-ledger.json`. | CI job `Earlier PR failures` (`PR_BODY` env, re-runs on `edited`) via `pr-failed-tests:check`; proof: `scripts/check-pr-failed-tests.test.mjs` |
| No tracked path or file content may still name the old product, except the reasoned allowlist. | `npm run leftover-names:check` via `scripts/check-leftover-names.mjs`; CI job `Leftover names`; proof: `scripts/check-leftover-names.test.mjs` |
| Version bumps go through a PR. Package and publish only after main CI succeeds for that exact HEAD. Publish via `npm run release` (`release.yml` on a `v*` tag). `cancel-in-progress` is PR-only. | `scripts/package.mjs` and `scripts/release.mjs` check CI. Release also checks tarball provenance. Root `prepublishOnly` refuses direct publish. Proof: `scripts/release.test.mjs` and `scripts/check-main-ci-green.test.mjs`. |

## 3. Keep agent context small

Keep this file, skills, and tool descriptions short. Add a rule only when agents actually miss it. Do not paste architecture essays, ticket history, or docs the agent can open on demand.

If you need to change this file or any agent instruction, keep the net size down: remove something stale when you add something new. Do not add tool descriptions or prompt text that crowd out the task.

## 4. Make local checks match CI

`.github/workflows/ci.yml` runs this same contract on pull requests and on push to `main` (`.github/workflows/release.yml` publishes npm and builds desktop installers on `v*` tags). The self-update handoff check needs Java. The enforced local contract is:

```sh
npm run typecheck
npm run lint
npm run build
npm run token-audit
npm run leftover-names:check
npm test
npm run desktop:check
npm run self-update-handoff:check
```

`npm run test:e2e` (`scripts/run-e2e.mjs`, [e2e](https://e2e.com/docs/quickstart.md) config in `e2e.config.ts`, tests in `tests/`) is the browser suite: it builds, boots the production build on a free port with a throwaway `HOME` (`scripts/e2e-server.mjs`, never `~/.fsf` or `:3100`) and drives it. Run it when UI or routes change; it needs Node ≥22.22.3 and downloads a Chromium on first run. `npm run test:e2e:coverage` fails when a route in `src/routes` has no test opening it. `npm run bugbash` fans out `e2e explore` charters (`scripts/bugbash-charters.txt`, `e2e.bugbash.config.ts`) on Ollama Cloud; it needs `OLLAMA_API_KEY` in your shell or a gitignored `.env.e2e` (e2e only; see `.env.example`).

`npm test` (`scripts/run-tests.mjs`) runs `src/**/*.test.mjs` and `scripts/**/*.test.mjs`. Each run gets a temp dir in the repo's gitignored `test-tmp/` (cut off from the repo's `.git` and `package.json`) and deletes it. Keep all FSF work, logs and scratch inside this repo; never use the system `/tmp` or `~/.cache`. While iterating, `npm test -- <changed test files>` is fine. Before claiming done, run the full set above. `npm run desktop` and `desktop:dist` (`scripts/desktop.mjs`) are for people, not checks. No lighter shortcut that can pass while the full suite fails. If you change these scripts or their selection logic, update this file in the same change.

## Design tokens (UI)

Before writing or modifying any UI code, read the relevant design file in `design/`. Use only tokens from `src/tokens.css` (Layer 2) and the documented Layer-2-by-convention tokens (`--space-*`, `--text-*`, `--radius-*`, `--shadow-*`, `--duration-*`, `--ease-*`). Colours are the semantic names on `:root` in `src/styles.css` (`--foreground`, `--background`, `--border`, `--accent`, `--danger`, etc.), not `--color-*` aliases; never raw colour literals. Do not introduce raw hex/rgb/oklch, px spacing, bare font sizes/weights, radii, shadows, z-index, or transition durations in component CSS or TSX. Run `npm run token-audit` before committing (scans CSS and TSX). Zero errors required.

## 5. Test agent behavior

When an agent makes a meaningful mistake, including one caused by a prompt or instruction, add a regression test (or an automated check) that would have failed. The next agent should hit that check, not a verbal reminder. Adapter/CLI decoding and `HOME` isolation mistakes are high-value checks here.

When proving FSF can install, update, chat, steer, or queue a coding harness, follow `.agents/skills/verify-fsf-harnesses/SKILL.md`. When proving tokens and `design/` match the code, follow `.agents/skills/verify-fsf-design-system/SKILL.md`. When changing self-update / Customize restart handoff (`afterInstall`, `restartWhenIdle`, `settleDone`, `waitAndRestart`), follow `.agents/skills/verify-fsf-self-update-handoff/SKILL.md` and run `npm run self-update-handoff:check`.

Write tests for the behavior users rely on, not a pile of weak smoke tests. Do not delete or weaken a test that caught a real agent mistake.

## 6. Do not let review bots decide correctness

AI review comments are leads, not proof and not approval to merge. Give review bots a narrow job (for example, "flag only bugs in this diff"). Verify every finding yourself against the code and the failing or passing checks.

A change is ready when the enforced checks pass and the human is satisfied. A review bot thumbs-up is never sufficient. Do not treat a review bot's silence as a pass either.

## 7. Use current docs and isolated data

When you use a library or API, look up current official docs for this version. Do not rely on memory or outdated examples. For agent CLIs FSF wraps, use that CLI's current docs for the installed version.

Use sandbox, fixture, or generated copies of data. Never point an agent, a test, a migrator, or a debug script at the live installation's data (`~/.fsf` or other registered projects). If a task seems to require live data, stop and ask for a copy or a safer path.

## Before you finish

- You ran the section 4 contract and it passed (focused `node --test` while iterating is fine).
- You did not touch live data or other items in the never-list.
- New or changed behavior has a test, and any agent mistake you hit now has a check.
- This file and other agent instructions did not grow without reason.
