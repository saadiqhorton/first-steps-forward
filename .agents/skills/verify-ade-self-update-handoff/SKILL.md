---
name: verify-ade-self-update-handoff
description: Use when changing ADE self-update status, afterInstall, restartWhenIdle, Customize settleDone/finish/stay/skip/retry, switch restart/waitAndRestart/queueBuild, or when an update looks stuck on reapplying or updating after a restart handoff.
---

# Verify ADE self-update handoff

Project-local skill. Canonical copy: `.agents/skills/verify-ade-self-update-handoff/`. Identical real-file mirror: `.cursor/skills/verify-ade-self-update-handoff/` (not a symlink). Model traces can be read with the pstack `/statechart` skill.

Repo root is the working directory. Do not import `ade-local`, do not bind port `3100`, do not touch live `~/.ade`. Runner scratch is `test-tmp/self-update-handoff/` (gitignored).

## When

Covered files and functions:

| File | Functions / state |
| --- | --- |
| `src/local/self-update.mjs` | `createSelfUpdate`, `afterInstall`, `restartWhenIdle`, `begin`, `runNpmJob`, `runGitJob`, `work.state` |
| `src/local/customize/update.mjs` | `createUpdater.check`, `finish`, `settleDone`, `stay`, `skip`, `retry`, `kick` |
| `src/local/customize/switch.mjs` | `createSwitch.restart`, `waitAndRestart`, `queueBuild`, `mineChanged` |

`work.state` values the model uses: `idle`, `installing`, `reapplying`, `needs-you`, `waiting`, `restarting`, `installed`, `failed`. There is no `restarted` status: the old process's last report is `restarting`.

Do not use this skill for harness CLI install/update (`verify-ade-harnesses`) or for Customize change keep/remove without an ADE self-update.

## Command

Needs Java 11+ (`JAVA` / `JAVA_HOME` / `java` on PATH). First run downloads pinned `tla2tools.jar` (TLA+ v1.7.4) into `test-tmp/self-update-handoff/` and checks SHA-256.

```sh
npm run self-update-handoff:check
```

That is `node scripts/check-self-update-handoff.mjs`. It must (1) pass `models/self-update-handoff/SelfUpdateHandoff.cfg` (`ReportHandoffRestarting = TRUE`, current `afterInstall`) and (2) fail `SelfUpdateHandoffPreFix.cfg` (`FALSE`, pre-cc5de8e bare `return`). A pass on the fixture means the check can no longer see the bug — fix the model, do not weaken the properties.

## How a JS break is detected (the model is hand-written)

The check runs TLC on the hand-written model in `models/self-update-handoff/`, not on `self-update.mjs`. Changing the JS without updating the model leaves `SelfUpdateHandoff.cfg` green.

The scratch break of `afterInstall` (bare `return` on the cleared-attempt handoff) was caught by a **text sync test**, not by TLC: `src/local/self-update.handoff-check.test.mjs` reads the `if (!u)` branch of `afterInstall` in `src/local/self-update.mjs` (the slice from `if (!u)` up to `if (u.status`). It pins:

- the guard `handedOff || (sawDone && st.switch?.status === "restarting")` (today around lines 394–395)
- `return set({ state: "restarting", waitingFor: 0 })` on that branch
- that the same `if` is **not** a bare `return;` (the pre-cc5de8e code)

When that test trips, the JS no longer matches what the current cfg claims. Update `AfterInstallNoUpdateHandoff` in `SelfUpdateHandoff.tla` (or `ReportHandoffRestarting` in the `.cfg` files) **by hand**, then run `npm run self-update-handoff:check`. TLC reports `JobDoneIsTerminal` on the current cfg only after the model is updated to the broken JS. The pre-fix cfg is a labeled fixture that must keep failing; it does not watch the JS.

## Real bug vs modeling error

If TLC reports a violated invariant or deadlock on the **current** cfg:

1. Read the error trace as steps named in `SelfUpdateHandoff.tla` (those names are the JS functions).
2. Replay that order against the code, one await-bounded step per action. A Node test that drives `createSelfUpdate` + `createCustomize` (see `src/local/self-update.customize.test.mjs`) is the usual replay.
3. If the JS cannot take that step (wrong guard, extra await, impossible `status()` snapshot), the model is wrong: fix the model, keep the property.
4. If the JS can take that step, it is a product bug. Report it with the trace in the code's words. Do not weaken the property. Do not change product code unless the human asked for a fix.

## Intentional product change

When `afterInstall` / switch / `settleDone` is **supposed** to change:

1. Edit the model action that cites that function so one JS atomic step is still one action.
2. If a property should no longer hold, stop: that is a behavior change, not a model tweak. Get a human decision. Do not delete the invariant to go green.
3. Run `npm run self-update-handoff:check`. The pre-fix cfg must still fail unless the old bug is inexpressible — then replace that fixture with a new labeled one that TLC rejects.
4. Only then move **Sync commit** below to the commit you just confirmed.

## Coverage record

Sync commit: `cc5de8e1fdef61005e835d129162e9a0937b2041` (`fix(update): report restarting when Customize hands ADE to the launcher`). Move this hash only after confirming the model still describes the functions above at that commit (or a later commit that does not change them).

| Property | Claim | Harm if false |
| --- | --- | --- |
| `JobDoneIsTerminal` | When the update job has returned, `work.state` is idle / restarting / installed / failed — never left on reapplying, installing, waiting, or needs-you | UI stays on "reapplying" after Customize handed ADE to the launcher |
| `NoRestartingBeforeInstallDone` | `work.state` is restarting only after install+smoke succeeded | Status says restarting while the new bits are not in |
| `AtMostOneRestart` | `launcher().restart()` runs at most once | ADE is killed twice |
| `NeedsYouDoesNotRestart` | A re-apply that needs you does not restart | ADE restarts into a half-applied Customize tree |
| `StayDoesNotRestart` | Stay on the current version never restarts | ADE restarts after the user asked to stay |

Not covered: npm/git fetch contents, smoke-test ports, Desktop `server-update.ts` mapping, `switch.reconcile` after the process actually dies, a second overlapping `start()`.

`work.state` can remain `needs-you` for one `afterInstall` poll after `skipUpdate` has already moved Customize to `done` and `customize.restart()` has set the switch to `waiting`. Replay that against the poll loop before calling it a stuck-update bug; `NeedsYouDoesNotRestart` is on Customize `update.status`, not the lagged `work.state`.
