-------------------------- MODULE AdeSelfUpdateHandoff --------------------------
(***************************************************************************
 ADE self-update / Customize restart handoff.

 Tool: TLA+ with TLC (ordering and races between afterInstall's poll loop
 and Customize's updater/switch). Not a sequential theorem: the cc5de8e bug
 is an interleaving where the job returns while work.state is still
 "reapplying".

 Each action names the file:function it models. One await-bounded atomic
 step in the JS is one action here.

 Sync against: cc5de8e1fdef61005e835d129162e9a0937b2041
 (src/local/self-update.mjs afterInstall / restartWhenIdle; customize
 update.mjs settleDone / finish / stay / skip / retry; customize
 switch.mjs restart / waitAndRestart / queueBuild).
 ***************************************************************************)

EXTENDS Naturals

\* TRUE  = cc5de8e: afterInstall sets work.state "restarting" when Customize
\*          cleared the attempt after handoff.
\* FALSE = pre-cc5de8e: that branch `return`s and leaves the last state
\*          (typically "reapplying").
CONSTANT ReportHandoffRestarting

VARIABLES
  workState,     \* createSelfUpdate `work.state` (self-update.mjs)
  jobLive,       \* createSelfUpdate `job` is the in-flight promise
  watching,      \* afterInstall poll loop is running
  sawDone,       \* afterInstall local `sawDone`
  handedOff,     \* afterInstall local `handedOff`
  updateStatus,  \* ctx.data.update.status, or "none" if update is null
  switchStatus,  \* ctx.data.switch.status
  kept,          \* keptChanges(cs): there is a kept Customize change
  busy,          \* busySessions(sessions()) count, bounded {0,1}
  restartCount,  \* launcher().restart() invocations
  stayed,        \* stayOnCurrent chose the previous version
  installOk      \* npm/git install + smoke succeeded

vars == <<workState, jobLive, watching, sawDone, handedOff, updateStatus,
          switchStatus, kept, busy, restartCount, stayed, installOk>>

WorkStates == {"idle", "installing", "reapplying", "needs-you", "waiting",
               "restarting", "installed", "failed"}
UpdateStates == {"none", "applying", "needs-you", "done"}
SwitchStates == {"idle", "preparing", "pending", "waiting", "restarting", "failed"}

\* settleDone (customize/update.mjs) returns without clearing when switch is
\* one of these. The model also allows a later clear after its awaits; see
\* SettleDoneClearsUpdate.
ProtectedSwitch == {"pending", "preparing", "waiting", "restarting", "failed"}

-----------------------------------------------------------------------------
\* Bounds and assumptions (what this model is not).
\*
\* - One update job. start() 409s when `job || starting` (self-update.mjs begin).
\* - busy only decreases: no new agent turn starts during the update.
\* - Install/smoke is one success-or-fail step. Half-install + putBack is
\*   "failed", not a second restart.
\* - Customize agent turns, cherry-picks, and checks collapse to
\*   UpdaterNeedsYou | UpdaterFinishes.
\* - launcher().restart is present (Desktop / supervised ADE). The
\*   `installed` status (no launcher) is not explored.
\* - Smoke-test ports, HOME remapping, npm registry, git fetch: out of scope.
\* - desktop/main/server-update.ts status mapping: out of scope.
\* - switch.reconcile() after the process actually dies: out of scope. Tests
\*   mock restart() without killing the process, which is this model.
\* - settleDone's protection check is not repeated after its awaits
\*   (lstat / depsHash / cleanupWork / dropBranches). afterInstall is
\*   written for `!st.update` while handedOff or switch is "restarting"
\*   (cc5de8e comment). SettleDoneClearsUpdate may fire once update is
\*   "done", including during waiting/restarting, so that observation is
\*   in the state space. If that is looser than a particular interleaving
\*   of the current JS, a counterexample still has to be replayed against
\*   the code before it is called a product bug.
-----------------------------------------------------------------------------

TypeOK ==
  /\ workState \in WorkStates
  /\ jobLive \in BOOLEAN
  /\ watching \in BOOLEAN
  /\ sawDone \in BOOLEAN
  /\ handedOff \in BOOLEAN
  /\ updateStatus \in UpdateStates
  /\ switchStatus \in SwitchStates
  /\ kept \in BOOLEAN
  /\ busy \in {0, 1}
  /\ restartCount \in 0..2
  /\ stayed \in BOOLEAN
  /\ installOk \in BOOLEAN

Init ==
  /\ workState = "idle"
  /\ jobLive = FALSE
  /\ watching = FALSE
  /\ sawDone = FALSE
  /\ handedOff = FALSE
  /\ updateStatus = "none"
  /\ switchStatus = "idle"
  /\ kept \in BOOLEAN
  /\ busy \in {0, 1}
  /\ restartCount = 0
  /\ stayed = FALSE
  /\ installOk = FALSE

-----------------------------------------------------------------------------
\* createSelfUpdate.begin / runNpmJob / runGitJob (self-update.mjs):
\* claim the job, set installing. Second start is not in the model (409).
StartInstall ==
  /\ workState = "idle"
  /\ ~jobLive
  /\ ~installOk
  /\ ~stayed
  /\ workState' = "installing"
  /\ jobLive' = TRUE
  /\ UNCHANGED <<watching, sawDone, handedOff, updateStatus, switchStatus,
                 kept, busy, restartCount, stayed, installOk>>

\* runNpmJob / runGitJob: install or smoke fails; putBack; failed().
InstallFails ==
  /\ workState = "installing"
  /\ jobLive
  /\ workState' = "failed"
  /\ jobLive' = FALSE
  /\ UNCHANGED <<watching, sawDone, handedOff, updateStatus, switchStatus,
                 kept, busy, restartCount, stayed, installOk>>

\* afterInstall: no kept changes → restartWhenIdle (sets waiting first).
\* afterInstall + updater.check: kept changes → status "applying", watch loop.
InstallSucceeds ==
  /\ workState = "installing"
  /\ jobLive
  /\ installOk' = TRUE
  /\ IF ~kept
     THEN /\ workState' = "waiting"
          /\ watching' = FALSE
          /\ updateStatus' = "none"
     ELSE /\ workState' = "reapplying"
          /\ watching' = TRUE
          /\ updateStatus' = "applying"
  /\ UNCHANGED <<jobLive, sawDone, handedOff, switchStatus, kept, busy,
                 restartCount, stayed>>

\* afterInstall: checkForUpdate returned a reason other than already-updating
\* / up-to-date (blocked / no source). Bits are in; re-apply did not start.
CheckBlocked ==
  /\ workState = "installing"
  /\ jobLive
  /\ kept
  /\ workState' = "failed"
  /\ jobLive' = FALSE
  /\ installOk' = TRUE
  /\ UNCHANGED <<watching, sawDone, handedOff, updateStatus, switchStatus,
                 kept, busy, restartCount, stayed>>

\* restartWhenIdle (self-update.mjs): no agent working → state restarting,
\* flush, launcher.restart(). Used when there are no kept changes, or when
\* Customize finished with nothing to switch to (every change left out).
RestartWhenIdleGo ==
  /\ workState = "waiting"
  /\ ~watching
  /\ jobLive
  /\ busy = 0
  /\ workState' = "restarting"
  /\ jobLive' = FALSE
  /\ restartCount' = restartCount + 1
  /\ UNCHANGED <<watching, sawDone, handedOff, updateStatus, switchStatus,
                 kept, busy, stayed, installOk>>

\* busySessions drops (restartWhenIdle / waitAndRestart poll).
AgentsIdle ==
  /\ busy = 1
  /\ busy' = 0
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 updateStatus, switchStatus, kept, restartCount, stayed, installOk>>

-----------------------------------------------------------------------------
\* createUpdater.run / finish (customize/update.mjs): kept changes applied,
\* mine moved, mineChanged queues a build (switch.mjs queueBuild → preparing).
UpdaterFinishes ==
  /\ watching
  /\ updateStatus = "applying"
  /\ updateStatus' = "done"
  /\ switchStatus' = "preparing"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff, kept,
                 busy, restartCount, stayed, installOk>>

\* createUpdater.apply / verify: a change needs you. afterInstall keeps watching.
UpdaterNeedsYou ==
  /\ watching
  /\ updateStatus = "applying"
  /\ updateStatus' = "needs-you"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 switchStatus, kept, busy, restartCount, stayed, installOk>>

\* retryUpdate (customize/update.mjs retry): status applying, kick().
UserRetry ==
  /\ watching
  /\ updateStatus = "needs-you"
  /\ updateStatus' = "applying"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 switchStatus, kept, busy, restartCount, stayed, installOk>>

\* skipUpdate of the last change, then kick → finish. Lands on stock; the
\* next build typically goes idle (target === running).
UserSkipLast ==
  /\ watching
  /\ updateStatus = "needs-you"
  /\ updateStatus' = "done"
  /\ switchStatus' = "preparing"
  /\ kept' = FALSE
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff, busy,
                 restartCount, stayed, installOk>>

\* stay() (customize/update.mjs): ctx.data.update = null, stayedOn = to.
\* afterInstall observes this on a later poll (AfterInstallStay).
UserStay ==
  /\ watching
  /\ updateStatus = "needs-you"
  /\ updateStatus' = "none"
  /\ stayed' = TRUE
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 switchStatus, kept, busy, restartCount, installOk>>

\* queueBuild success: target !== running → pending (switch.mjs).
BuildToPending ==
  /\ switchStatus = "preparing"
  /\ switchStatus' = "pending"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 updateStatus, kept, busy, restartCount, stayed, installOk>>

\* queueBuild success: target === running → idle (skip-all / already on it).
BuildToIdle ==
  /\ switchStatus = "preparing"
  /\ switchStatus' = "idle"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 updateStatus, kept, busy, restartCount, stayed, installOk>>

\* queueBuild catch: switch status failed.
BuildFails ==
  /\ switchStatus = "preparing"
  /\ switchStatus' = "failed"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 updateStatus, kept, busy, restartCount, stayed, installOk>>

-----------------------------------------------------------------------------
\* afterInstall loop body, after `const st = await customize.status()`.
\* JS is single-threaded between awaits; customize.restart() is the next await.

AfterInstallSeeApplying ==
  /\ watching
  /\ updateStatus = "applying"
  /\ workState # "reapplying"
  /\ workState' = "reapplying"
  /\ UNCHANGED <<jobLive, watching, sawDone, handedOff, updateStatus,
                 switchStatus, kept, busy, restartCount, stayed, installOk>>

AfterInstallSeeNeedsYou ==
  /\ watching
  /\ updateStatus = "needs-you"
  /\ workState # "needs-you"
  /\ workState' = "needs-you"
  /\ UNCHANGED <<jobLive, watching, sawDone, handedOff, updateStatus,
                 switchStatus, kept, busy, restartCount, stayed, installOk>>

\* u.status === "done" && sw === "failed" → failed(); job ends.
AfterInstallSeeBuildFailed ==
  /\ watching
  /\ updateStatus = "done"
  /\ switchStatus = "failed"
  /\ workState' = "failed"
  /\ watching' = FALSE
  /\ jobLive' = FALSE
  /\ sawDone' = TRUE
  /\ UNCHANGED <<handedOff, updateStatus, switchStatus, kept, busy,
                 restartCount, stayed, installOk>>

\* u.status === "done" && sw === "pending": await customize.restart();
\* handedOff = true. switch.restart sets waiting and does not await
\* waitAndRestart (switch.mjs).
AfterInstallHandoff ==
  /\ watching
  /\ updateStatus = "done"
  /\ switchStatus = "pending"
  /\ ~handedOff
  /\ sawDone' = TRUE
  /\ handedOff' = TRUE
  /\ switchStatus' = "waiting"
  /\ UNCHANGED <<workState, jobLive, watching, updateStatus, kept, busy,
                 restartCount, stayed, installOk>>

\* u.status === "done" && sw === "waiting" → set waiting (stay in the loop).
AfterInstallSeeSwitchWaiting ==
  /\ watching
  /\ updateStatus = "done"
  /\ switchStatus = "waiting"
  /\ workState # "waiting"
  /\ workState' = "waiting"
  /\ sawDone' = TRUE
  /\ UNCHANGED <<jobLive, watching, handedOff, updateStatus, switchStatus,
                 kept, busy, restartCount, stayed, installOk>>

\* u.status === "done" && sw === "restarting" → set restarting; return.
AfterInstallSeeSwitchRestarting ==
  /\ watching
  /\ updateStatus = "done"
  /\ switchStatus = "restarting"
  /\ workState' = "restarting"
  /\ watching' = FALSE
  /\ jobLive' = FALSE
  /\ sawDone' = TRUE
  /\ UNCHANGED <<handedOff, updateStatus, switchStatus, kept, busy,
                 restartCount, stayed, installOk>>

\* handedOff && sw not in {waiting, failed} → set restarting; return.
\* (switch already left "waiting": restarting, idle, pending, preparing.)
AfterInstallHandoffComplete ==
  /\ watching
  /\ updateStatus = "done"
  /\ handedOff
  /\ switchStatus \notin {"waiting", "failed"}
  /\ workState' = "restarting"
  /\ watching' = FALSE
  /\ jobLive' = FALSE
  /\ UNCHANGED <<sawDone, handedOff, updateStatus, switchStatus, kept, busy,
                 restartCount, stayed, installOk>>

\* u.status === "done" && sw in {preparing, idle, ...}: else set reapplying.
AfterInstallSeeDoneStillApplying ==
  /\ watching
  /\ updateStatus = "done"
  /\ switchStatus \in {"preparing", "idle"}
  /\ workState # "reapplying"
  /\ workState' = "reapplying"
  /\ sawDone' = TRUE
  /\ UNCHANGED <<jobLive, watching, handedOff, updateStatus, switchStatus,
                 kept, busy, restartCount, stayed, installOk>>

\* waitAndRestart (switch.mjs): status waiting, no busy agents, build ready
\* → set restarting; launcher.restart().
WaitAndRestart ==
  /\ switchStatus = "waiting"
  /\ busy = 0
  /\ switchStatus' = "restarting"
  /\ restartCount' = restartCount + 1
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 updateStatus, kept, busy, stayed, installOk>>

\* settleDone (customize/update.mjs): ctx.data.update = null.
\* Guard at the start skips ProtectedSwitch; awaits then assign. The
\* assignment is modeled without re-checking switch, and afterInstall's
\* `if (!u)` branch is written for handoff/restarting (cc5de8e).
SettleDoneClearsUpdate ==
  /\ updateStatus = "done"
  /\ updateStatus' = "none"
  /\ UNCHANGED <<workState, jobLive, watching, sawDone, handedOff,
                 switchStatus, kept, busy, restartCount, stayed, installOk>>

\* if (!u) && (handedOff || (sawDone && switch === "restarting"))
\* cc5de8e: return set({ state: "restarting", waitingFor: 0 })
\* pre-cc5de8e: return  (work.state unchanged → last "reapplying"/"waiting")
AfterInstallNoUpdateHandoff ==
  /\ watching
  /\ updateStatus = "none"
  /\ (handedOff \/ (sawDone /\ switchStatus = "restarting"))
  /\ watching' = FALSE
  /\ jobLive' = FALSE
  /\ IF ReportHandoffRestarting
     THEN workState' = "restarting"
     ELSE UNCHANGED workState
  /\ UNCHANGED <<sawDone, handedOff, updateStatus, switchStatus, kept, busy,
                 restartCount, stayed, installOk>>

\* if (!u) && stayedOn: putBack; state idle; outcome.stayed.
AfterInstallStay ==
  /\ watching
  /\ updateStatus = "none"
  /\ stayed
  /\ ~(handedOff \/ (sawDone /\ switchStatus = "restarting"))
  /\ workState' = "idle"
  /\ watching' = FALSE
  /\ jobLive' = FALSE
  /\ UNCHANGED <<sawDone, handedOff, updateStatus, switchStatus, kept, busy,
                 restartCount, stayed, installOk>>

\* if (!u): "Finished with nothing to switch to" → restartWhenIdle.
AfterInstallNothingToSwitch ==
  /\ watching
  /\ updateStatus = "none"
  /\ ~stayed
  /\ ~(handedOff \/ (sawDone /\ switchStatus = "restarting"))
  /\ workState' = "waiting"
  /\ watching' = FALSE
  /\ UNCHANGED <<jobLive, sawDone, handedOff, updateStatus, switchStatus,
                 kept, busy, restartCount, stayed, installOk>>

\* A finished job (or never-started idle is NOT this): stutter so TLC
\* deadlock is only "watching with no step", not "valid end state".
TerminalStutter ==
  /\ ~watching
  /\ ~jobLive
  /\ (installOk \/ workState = "failed" \/ stayed)
  /\ workState \in {"idle", "restarting", "installed", "failed"}
  /\ UNCHANGED vars

-----------------------------------------------------------------------------
Next ==
  \/ StartInstall
  \/ InstallFails
  \/ InstallSucceeds
  \/ CheckBlocked
  \/ RestartWhenIdleGo
  \/ AgentsIdle
  \/ UpdaterFinishes
  \/ UpdaterNeedsYou
  \/ UserRetry
  \/ UserSkipLast
  \/ UserStay
  \/ BuildToPending
  \/ BuildToIdle
  \/ BuildFails
  \/ AfterInstallSeeApplying
  \/ AfterInstallSeeNeedsYou
  \/ AfterInstallSeeBuildFailed
  \/ AfterInstallHandoff
  \/ AfterInstallSeeSwitchWaiting
  \/ AfterInstallSeeSwitchRestarting
  \/ AfterInstallHandoffComplete
  \/ AfterInstallSeeDoneStillApplying
  \/ WaitAndRestart
  \/ SettleDoneClearsUpdate
  \/ AfterInstallNoUpdateHandoff
  \/ AfterInstallStay
  \/ AfterInstallNothingToSwitch
  \/ TerminalStutter

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* Properties. Do not weaken these to make a broken model pass.

\* Harm: Desktop/UI keeps showing "reapplying" / "updating" after the job
\* has returned, so a finished (or handed-off) update looks stuck forever.
JobDoneIsTerminal ==
  (~jobLive /\ ~watching) =>
    workState \in {"idle", "restarting", "installed", "failed"}

\* Harm: the status says "restarting" while the new ADE is not installed
\* (smoke never ran, or install failed).
NoRestartingBeforeInstallDone ==
  workState = "restarting" => installOk

\* Harm: ADE is asked to die twice (Customize switch and restartWhenIdle
\* both call launcher.restart).
AtMostOneRestart ==
  restartCount <= 1

\* Harm: ADE restarts into a half-applied Customize tree while Customize
\* still needs a retry/skip/stay (`ctx.data.update.status === "needs-you"`).
\* self-update `work.state` can lag one afterInstall poll after skip() already
\* moved Customize to "done" (see AfterInstallHandoff); that lag is not this
\* invariant — the promise is "never restarts while it needs you" on Customize.
NeedsYouDoesNotRestart ==
  updateStatus = "needs-you" =>
    /\ restartCount = 0
    /\ switchStatus \notin {"waiting", "restarting"}

\* Harm: ADE restarts into the new version after "Stay on the current version".
StayDoesNotRestart ==
  stayed =>
    /\ restartCount = 0
    /\ workState \in {"idle", "needs-you", "reapplying"}

=============================================================================
)