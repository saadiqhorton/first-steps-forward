# Design System Slop Check

**Product:** ADE (`@dezignerdrugz/ade`) — web UI and ADE Desktop shell  
**Date:** 2026-12-09  
**Skill:** [ECC `design-system`](https://github.com/affaan-m/ecc/blob/main/skills/design-system/SKILL.md) (`/design-system audit` + `/design-system slop-check`)  
**Baseline:** [`audit-2026-12-09.md`](./audit-2026-12-09.md) (28 findings, Anthropic skill, 64/100)  
**This PR:** report only. No UI, token, or audit-script changes (another agent is fixing the 28).

Screenshots live in [`slop-check-2026-12-09/screenshots/`](./slop-check-2026-12-09/screenshots/). They are UI-only crops from the same throwaway ADE fixture as the baseline audit (`HOME`/`USERPROFILE` remapped, `PORT=0`, never `~/.ade` or port 3100). This run did not relaunch ADE (no `node_modules` in this VM). Static review and `npm run token-audit` are fresh on this revision.

---

## Score

**64 / 100** (10 dimensions × 0–10, ECC Mode 2)

| # | Dimension | Score | One-line |
|---|-----------|------:|----------|
| 1 | Color consistency | 7 | Real paper/ink/amber palette; TSX still ships raw hex and Layer-1 names. |
| 2 | Typography hierarchy | 7 | Geist / Inter / IBM Plex is a voice. Workshop `7px`/`15px`/`28px` and `font-bold` leak. |
| 3 | Spacing rhythm | 6 | A 4px `--space-*` scale exists; `--space-px-*` is a museum of prior pixels. |
| 4 | Component consistency | 4 | Three buttons, two overlay families, two tabs, leftover shadcn motion. |
| 5 | Responsive behavior | 6 | Phone top bar is considered; picker `min-w-[720px]` and section tabs clip. |
| 6 | Dark mode | 8 | Web `data-theme` is complete. Desktop follows OS only. |
| 7 | Animation | 6 | Status pulse is earned. shadcn `zoom-in-95` and `backdrop-blur-xl` are not. |
| 8 | Accessibility | 5 | Focus often invisible; several hit targets under 24px. |
| 9 | Information density | 8 | Dense workbench, generally calm. Picker and Agents are crowded. |
| 10 | Polish | 7 | Empty home is specific. 404 copy, nested dialogs, and Markdown asterisks are not. |

`npm run token-audit` on this revision: **0 error(s), 41 warning(s)** (exit 0). Same split as the baseline: CSS enforce paths clean; TSX colour / type / radius / z-index do not fail the gate.

---

## Mode 3 — AI slop checklist

ECC Mode 3 flags generic AI-generated patterns. ADE is **not** a purple-gradient landing page. The product voice (warm paper, amber, Geist display) is real. Slop here is **off-system leftovers**: shadcn defaults, unused Arc marketing tokens, and a second, rounder overlay stack.

| Tell | Verdict | Where |
|------|---------|--------|
| Gratuitous gradients on everything | **Pass** | Product UI does not paint gradient heroes. Arc defines unused `--arc-gradient*` (lavender → peach). Fade *masks* on segmented control / text-shimmer are functional, not decoration. |
| Purple-to-blue defaults | **Pass (product) / latent (kit)** | ADE accent is amber. Vendored Arc still ships `:root[data-accent="violet"] { --accent: #7747ff }` and a lavender brand gradient. Product never sets `data-accent="violet"`. |
| Glass morphism cards with no purpose | **Fail (local)** | Floating browser chrome uses `backdrop-blur-xl`. Customize restart veil uses `backdrop-blur-sm`. Not a glass design system — two one-offs. |
| Rounded corners on things that shouldn't be rounded | **Fail** | Workbench dialogs are `sm:rounded-md`. Homemade overlays are `rounded-2xl` / `rounded-xl`. File thumbs are `rounded-[3px]`. Three radius languages. |
| Excessive animations on scroll | **Pass** | No scroll-driven choreography. Motion is rise / pulse / GlideIndicator / shadcn zoom. |
| Generic hero with centered text over stock gradient | **Pass (home) / Fail (404)** | Empty home is specific (“A quieter place to build”) on flat paper — not a stock hero. 404 is the textbook centered “Page not found / you're looking for” block inside the shell. |
| Sans-serif font stack with no personality | **Pass** | Geist display + Inter body + IBM Plex Mono is a considered workbench, not system-ui-only. |

---

## Top 10

1. **One button API.** Product uses `btn-amber` / `btn-quiet`. Arc `Button` is documented and unused. shadcn `buttonVariants` still skins AlertDialog. Different radius, opacity, and focus.
2. **Make keyboard focus visible on every control.** `--focus-ring: transparent` plus `focus-visible:outline-none` with no replacement. TopBar already uses an amber outline; copy that or pick a filled selected state.
3. **One overlay primitive.** Radix Agents / Custom ACP (`sm:rounded-md`) vs homemade `rounded-2xl shadow-lg p-6` (Harness, Sign-in, Notice, TokenGate) vs homemade `rounded-xl shadow-xl` (skill import/transfer). Nested Install sits on Agents with two close targets.
4. **Fail `token-audit` on TSX raw colour and arbitrary type.** 41 warnings, exit 0. Host Terminal hex is suggested as `--accent` (wrong). Tokens for that chrome already exist.
5. **Rewrite the 404.** “The page you're looking for doesn't exist or has been moved.” is generic AI copy, and it still shares the shell with “No preview yet.”
6. **Hit targets ≥ 24px.** Collapse handle 20px, mic chevron 20×36, thinking trigger ~16px, terminal-tab close 20px.
7. **Drop shadcn enter motion and glass.** `zoom-in-95` / `animate-in` / `tw-animate-css` and `backdrop-blur-xl` read as a different product.
8. **Speak semantic colour in product classNames.** `text-ink` / `bg-paper` / `border-line` contradict `design/foundations/color.md`. 404 already uses `text-foreground` — two vocabularies.
9. **Make the agent picker wrap.** `min-w-[720px]` cannot fit a phone.
10. **Stop minting `--space-px-*` / `--text-composer-*` / `--radius-workspace-*`.** Map literals onto `--space-*` / `--text-*` / `--radius-*` or freeze the one-offs as deprecated aliases.

---

## Findings

Severity: **High** = daily visual/a11y inconsistency. **Medium** = off-system or duplicated UI. **Low** = leftover kit, copy, or polish.  
**Overlap:** `repeat N` = still present from the 28. `new` = not numbered there (inventory mentions do not count as numbered).

### High

#### 1. Focus rings are opt-in and often absent — **repeat 1**

- **Where:** `src/components/arc/foundation.css:42` and `:94` (`--focus-ring: transparent`). shadcn `focus-visible:ring-ring` maps `--color-ring` → that token (`src/styles.css:71`). Composer textarea `focus-visible:outline-none` (`Composer.tsx:746`). Dialog close uses `focus:ring-ring` (`ui/dialog.tsx:47`) so the halo is also invisible. Contrast: TopBar `focus-visible:outline-2 focus-visible:outline-amber` (`TopBar.tsx:17`).
- **Why it reads as slop:** Arc’s “no rings” rule and shadcn’s `ring-ring` template coexist. Keyboard users get neither a halo nor a consistent filled selected state. Mix of “designed away” and “forgot.”
- **Fix:** Set `--focus-ring` to a visible semantic colour, *or* document a non-ring treatment and apply the TopBar amber outline on every control (textareas, Radix close, composer tools). Do not leave a mix.

#### 2. Hit targets under 24px — **repeat 2**

- **Where:** `--size-hit-collapse: 20px` (`src/tokens.css:136`, used `src/styles.css:495–496`). Mic chevron `h-9 w-5` (`DictationControl.tsx:18`). Thinking trigger is underline-only (`SessionMessage.tsx:147`). Terminal tab close `size-5` (`RightPaneTabs.tsx:90`).
- **Why it reads as slop:** `btn-xs` is already 24px (`h-6`). Smaller chrome looks like unreviewed icon buttons, not a dense-but-intentional floor.
- **Fix:** `--size-hit-collapse: 24px` (or 28px to match `size-7`); mic chevron `w-7`; thinking control `min-h-6` + padding; terminal close `size-7`.

#### 3. Three living button systems — **repeat 3**

- **Where:** Arc `src/components/arc/button/` — **zero** `from "@/components/arc/button"` imports under `src/`. Product utilities `btn-amber` / `btn-quiet` (`src/styles.css:268–330`). shadcn `src/components/ui/button.tsx:7–13` (`rounded-lg`, `disabled:opacity-50`, `focus-visible:ring-ring`, `bg-primary`) still used by AlertDialog.
- **Why it reads as slop:** Classic AI/scaffold tell: keep the generated Button, keep the library Button, then invent a third CSS utility the app actually uses. Radius, disabled opacity, and focus all disagree.
- **Fix:** Document `btn-amber` / `btn-quiet` / `btn-xs|sm|md` as the product API. Quarantine or delete unused Arc Button. Point AlertDialog at the utilities.

#### 4. `token-audit` is green while TSX hardcodes colour, type, radius, z-index — **repeat 4**

- **Where:** `scripts/token-audit.js:238–246` (`isEnforcePath` is CSS-only). TSX rules are `severity: "warning"`. `suggestToken` colour fallback is always `--accent` (`:308–310`). This run: **0 errors, 41 warnings** (`tsx-raw-color=8`, `tsx-arbitrary-font-size=5`, `tsx-arbitrary-radius=5`, `tsx-arbitrary-z=22`).
- **Examples:** `HostTerminalPane.tsx:72,320,329` (`#171715`, `#e9ece3`, `#e1ad61`); `Shell.tsx:698` `bg-[#282320]`; `FileThumb.tsx:104` `text-[7px]`; BrowserSurface a dozen `z-[N]`.
- **Why it reads as slop:** The gate that is supposed to keep Layer 3 out cannot see the files agents actually edit. Wrong suggestions (`#171715` → amber) teach the next edit to “fix” terminal chrome with `--accent`.
- **Fix:** Promote `tsx-raw-color` and `tsx-arbitrary-font-size` to error (or `--strict`). Map terminal hex to existing `--color-terminal-*`. Teach `suggestToken` nearest-colour matching.

#### 5. Agent picker cannot fit a phone — **repeat 5**

- **Where:** `AgentPicker.tsx:428–429` `min-w-[720px]` five-column grid; footer `AgentPicker.tsx:766` and `AgentPresets.tsx:152` same min-width.
- **Screenshot:** [`light-harness-picker.png`](./slop-check-2026-12-09/screenshots/light-harness-picker.png) (desktop). At 390px it can only scroll sideways.
- **Why it reads as slop:** A generated “data table in a popover” that was never reflowed. The rest of the shell collapses to icons; this panel does not.
- **Fix:** Stack columns under `@container` / `max-sm`; keep five columns from `lg` up.

#### 6. Disabled opacity is three different numbers — **repeat 6**

- **Where:** Token `--opacity-disabled: 0.52` (`src/tokens.css:126`). Utilities honor it. Product adds `disabled:opacity-50` (Composer, AgentsPanel, skills, computer pane) or `disabled:opacity-60` (SessionView, PermissionRequestCard, Composer send). shadcn Button is `disabled:opacity-50` (`ui/button.tsx:8`).
- **Why it reads as slop:** Same control, three grey-outs. Tailwind opacity on top of `btn-*` fights the token.
- **Fix:** Drop the Tailwind opacity overrides; let `btn-*` own disabled. Align shadcn (or stop using it).

### Medium

#### 7. Layer-1 colour names are the de facto system — **repeat 7**

- **Where:** `design/foundations/color.md` “Don’t use Layer 1 names (`--ink`, `--amber`) when a semantic name exists.” Product classNames are overwhelmingly `text-ink` / `bg-paper` / `border-line` / `text-dim` (~80 files under `src/components/ade/`). `text-foreground` appears in 404/error (`__root.tsx`) and leftover shadcn/agent-activity, not in the workbench.
- **Why it reads as slop:** Two colour languages. New code copies whichever file it was standing in. Dark/light semantic intent (`--text-muted` vs `--dim`) is bypassed.
- **Fix:** Prefer `text-foreground`, `bg-background`, `border-border`, `text-muted-foreground`, `bg-accent` in new and migrated TSX. Keep Layer-1 names as `@theme` aliases only.

#### 8. Token file is a museum of prior pixels — **repeat 8**

- **Where:** `src/tokens.css:37–54` `--space-px-5`…`--space-px-80`; `:59–64` `--text-composer-13`…`50`; `:89–93` `--radius-composer-*`; `:161–168` `--text-workspace-*` / `--radius-workspace-*`. `--font-weight-semibold: 600` (`:16`) is defined even though Arc/AGENTS allow 400/500 only.
- **Why it reads as slop:** Literals were renamed, not scaled. The audit stays green because `42px` became `--text-composer-42`. Next agent will add `--space-px-17`.
- **Fix:** New UI uses `--space-*` / `--text-*` / `--radius-*` only. Freeze one-offs as deprecated aliases. Delete `--font-weight-semibold` or stop using 600.

#### 9. Homemade overlay stack vs Radix Dialog — **repeat 10** (expanded)

- **Where:**
  - Radix (in-system): Agents `sm:rounded-md` (`AgentsDialog.tsx:19`), Custom ACP (`CustomAcpDialog.tsx:111`).
  - Homemade `rounded-2xl border … p-6 shadow-lg`: `HarnessDialog.tsx:85–92`, `SignInDialog.tsx:46–52`, `NoticeDialog.tsx:62`, `TokenGate.tsx:32–33`.
  - Homemade `rounded-xl shadow-xl`: `SkillImportDialog.tsx:132–136`, `SkillTransferDialog.tsx:64`.
- **Screenshot:** [`light-harness-install-dialog.png`](./slop-check-2026-12-09/screenshots/light-harness-install-dialog.png) — rounder Install card nested on squarer Agents, two close targets, two scrims.
- **Why it reads as slop:** ECC “rounded corners on things that shouldn't be rounded.” `rounded-2xl + p-6 + shadow-lg + animate-rise` is the default AI modal. TokenGate is a generic centered “Unlock …” card. Skill dialogs invent a third radius (`rounded-xl`) and a third elevation (`shadow-xl`).
- **Fix:** One Radix Dialog (or AlertDialog) with `border-line bg-paper sm:rounded-md`. No nested homemade scrims. TokenGate can keep a dedicated route but should use `card-panel` / `--radius-panel`, not `rounded-2xl`.

#### 10. Core product surfaces have no component doc — **repeat 9**

- **Where:** 18 files under `design/components/`. Missing: AgentPicker, AgentsPanel, CustomAcpDialog, HarnessDialog, SessionView (steer/queue), PermissionRequestCard, WorkspaceHub, ComposerAttachments, DictationControl, desktop address bar / rail.
- **Why it reads as slop:** Docs still lead with unused Arc Button, so agents regenerate the wrong control. Not a pixel bug; it is how the next slop lands.
- **Fix:** Document the surfaces ADE is investing in. Lead `button.md` with the utilities.

#### 11. shadcn enter/exit motion is a second animation language — **new**

- **Where:** `src/styles.css:3` `@import "tw-animate-css"`. `ui/dialog.tsx:24,41` `data-[state=open]:animate-in … zoom-in-95`. Same on `ui/alert-dialog.tsx:19,37` and `ui/dropdown-menu.tsx:49,67` (`slide-in-from-*-2`, `fade-in-0`). Product motion is `--duration-*` + `animate-rise` / `animate-pulse-soft` / GlideIndicator.
- **Why it reads as slop:** ECC “excessive / gratuitous animation” applied to every overlay. The 95% zoom + fade is the shadcn/AI default, not Arc’s one continuous movement.
- **Fix:** Remove `tw-animate-css` from product overlays. Open with opacity/`animate-rise` (already tokenized) or no enter animation. Keep reduced-motion.

#### 12. Glass morphism on browser chrome — **new**

- **Where:** `BrowserMiniPlayer.tsx:219` `rounded-full bg-panel/90 … shadow-lg backdrop-blur-xl`. `SwitchCard.tsx:241` restart veil `bg-paper/80 … backdrop-blur-sm`.
- **Why it reads as slop:** ECC glass-morphism tell. ADE surfaces are opaque paper/panel. Blur is a foreign material used twice with no token.
- **Fix:** Opaque `bg-panel` + `ring-1 ring-line` (the rest of the pill already has the ring). Veil: `bg-scrim` or opaque paper, no blur.

#### 13. Provider-error copy only when `status === "blocked"` — **repeat 11**

- **Where:** `SessionView.tsx:440–484`. Stopped + `failureKind: "provider_quota"` shows the generic stopped thread.
- **Why it reads as slop:** Generic red banner instead of the specific sentence the product already wrote.
- **Fix:** Show `failureKind` banners for `stopped` as well as `blocked`.

#### 14. Thinking control exposes both labels to AT — **repeat 12**

- **Where:** `SessionMessage.tsx:147–149` CSS-hides `.show` / `.hide`; accessible name concatenates “Show thinkingHide thinking.”
- **Why it reads as slop:** CSS-only toggle copy is a generated Collapsible pattern, not a designed control.
- **Fix:** One label, `hidden`, or `aria-expanded`.

#### 15. Workspace cards leak Markdown markers — **repeat 13**

- **Where:** `WorkspaceHub.tsx:372` puts `thread.preview` in a `<small>`. Fixture preview `Start with the **README** in demo` renders asterisks.
- **Why it reads as slop:** Unparsed Markdown in a card is the “forgot to strip” default.
- **Fix:** Strip markers or inline-render one line. Do not pass Markdown into a plain span.

#### 16. Section tabs overflow on a 390px viewport — **repeat 14**

- **Where:** `SectionTabs.tsx:74–76` `overflow-x-auto` with scrollbar hidden. “Processes” clips to “Proce” with no fade or overflow menu.
- **Why it reads as slop:** Hidden scroll without an affordance looks broken, not designed-dense.
- **Fix:** Horizontal scroll with edge fade, or a compact overflow menu. (Do not commit screenshots that show local fixture paths.)

#### 17. 404 is a generic centered hero inside the shell — **repeat 15** + **new copy**

- **Where:** `__root.tsx:18–34` (`min-h-screen` centered block, `heading-display text-5xl` “404”, body “The page you're looking for doesn't exist or has been moved.”). Rendered in `<Shell>`, so the right browser pane still says “No preview yet.”
- **Screenshot:** [`light-404.png`](./slop-check-2026-12-09/screenshots/light-404.png)
- **Why it reads as slop:** ECC generic-hero tell without the gradient. That sentence is stock scaffold copy. Empty home (below) proves ADE can write a specific empty state; 404 did not get that pass.
- **Fix:** ADE-specific sentence (“This path is not a project, session, or workspace page.”). Drop `min-h-screen` so it does not fight the shell. Consider `data-shell-boot="full"` for unknown routes.

#### 18. Font weight escapes the 400/500 rule — **repeat 16**

- **Where:** `font-semibold` in `BrowserFileNotShown.tsx:27,29`, `BrowserUnreachable.tsx:41,43`, `AgentCursor.tsx:85`. `font-bold` in `AgentLogo.tsx:62`. Token `--font-weight-semibold: 600` (`src/tokens.css:16`).
- **Why it reads as slop:** Browser error pages suddenly go semibold; the rest of ADE is medium. Looks like a different template.
- **Fix:** `font-medium` / `--font-weight-medium` only. Remove the 600 token.

#### 19. Duplicate relative time — **repeat 17**

- **Where:** `store.tsx:709` `"just now"` (used by `TimeAgo.tsx:4`). `WorkspaceHub.tsx:52–56` `"Just now"` / `"59m ago"`.
- **Why it reads as slop:** Same idea, two voices.
- **Fix:** One helper, one capitalization.

#### 20. Desktop shell is a parallel stylesheet — **repeat 18**

- **Where:** `desktop/renderer/src/styles/app.css:25–26` `line-height: 1.45; letter-spacing: 0;` (raw, vs `--leading-body` / `--tracking-body`). Reimplements `btn-xs|sm|md`. `App.tsx:22–28` theme is `prefers-color-scheme` only — no in-window switch.
- **Why it reads as slop:** A second, slightly-off ADE. Electron was not launched here (`desktop/node_modules` not installed); this row is source + CSS. token-audit scans this CSS and reported 0 errors.
- **Fix:** Import the same button utilities / leading tokens. Offer the same theme switch as the web app, or document OS-only as intentional.

#### 21. Custom ACP empty is strong; validating is easy to miss — **repeat 19**

- **Where:** Empty list `CustomAcpSection.tsx:155–169`. Validating shimmer in `CustomAcpDialog.tsx` (handshake often finishes before a frame). Nested on Agents (two close icons).
- **Screenshot:** [`light-agents-custom-acp-section.png`](./slop-check-2026-12-09/screenshots/light-agents-custom-acp-section.png)
- **Why it reads as slop:** Empty copy is specific (good). The Lucide-in-rounded-tile above it is the generic empty-state glyph Arc asks you not to use (see finding 29).
- **Fix:** Keep the copy. Drop or quiet the tile. Hold validating long enough to read, or skip it when the fail is instant.

#### 22. Steer vs post-stop queue are different UIs for one job — **repeat 20**

- **Where:** Running: Composer “Send now / Send later” (`Composer.tsx:756–878`). After stop: “Waiting to send” + “Send these / Don’t send” (`SessionView.tsx:514+`).
- **Why it reads as slop:** Two button rows, two radii, one task.
- **Fix:** Same buttons and radius for both. Document both.

#### 23. `tracking-widest` keyboard shortcuts — **new**

- **Where:** `ui/dropdown-menu.tsx:166` `text-xs tracking-widest opacity-60`.
- **Why it reads as slop:** Untouched shadcn shortcut style. Arc forbids wide tracking / all-caps energy. ADE copy is otherwise sentence case and calm.
- **Fix:** `font-mono text-2xs text-dim`, normal tracking.

#### 24. Error routes speak a different colour vocabulary — **new**

- **Where:** `__root.tsx:20–24` `bg-background` / `text-foreground` / `text-muted-foreground`. Workbench: `bg-paper` / `text-ink` / `text-dim`.
- **Why it reads as slop:** 404 looks like a different app’s error page dropped into ADE (see screenshot on finding 17).
- **Fix:** Same tokens as the workbench, whichever vocabulary you standardize on (finding 7).

#### 25. Processes page uses an eyebrow kicker — **new**

- **Where:** `src/routes/p.$projectId.processes.tsx:29–30` — mono `ADE` over `h1` “ADE processes”, plus `@lg:text-[28px]` (token-audit warning).
- **Why it reads as slop:** Arc never-do: eyebrow / kicker above a heading. The `28px` step is off the type scale (`text-2xl` is 1.75rem / 28px would be a one-off).
- **Fix:** Drop the kicker. `text-2xl` (or `--text-workshop-h2` if that is the real display step) without an arbitrary `text-[28px]`.

### Low

#### 26. Em dashes in document titles and some UI copy — **repeat 21**

- **Where:** Route titles e.g. `src/routes/index.tsx:8` `ADE — Project home`; `src/routes/p.$projectId.files.tsx` `Files — ADE`. UI: `SkillTransferDialog` / `SkillFileEditor` / `ActivityPanel` / `AddProjectForm` body copy; browser pane label “ADE — Project home” in the 404 screenshot.
- **Why it reads as slop:** Arc copy skill prefers comma / period / colon. Visible UI is mostly calm; titles still look generated.
- **Fix:** `ADE: Files` or `Files, ADE`. Same for UI sentences.

#### 27. `h-10.5` on Custom ACP / connector / argv fields — **repeat 22**

- **Where:** `CustomAcpDialog.tsx:24`, `ConnectorDialog.tsx:37`, `ArgvFields.tsx:4` — 42px, between `--control-height-sm` (36) and `--control-height-md` (44).
- **Fix:** A control-height token. Do not add `--text-composer-42` for this.

#### 28. `animate-pulse-soft` period is `1.6s` — **repeat 23**

- **Where:** `src/styles.css:95` `@theme` `--animate-pulse-soft: pulse-soft 1.6s ease-in-out infinite` — not `--duration-*`.
- **Fix:** `--duration-pulse: 1.6s` or pick `--duration-considered` and live with it.

#### 29. Icon-in-rounded-tile empty state — **new**

- **Where:** `CustomAcpSection.tsx:158–159` `size-8 … rounded-sm bg-ink/5` wrapping `SquareTerminal`.
- **Screenshot:** [`light-agents-custom-acp-section.png`](./slop-check-2026-12-09/screenshots/light-agents-custom-acp-section.png)
- **Why it reads as slop:** Arc never-do: icons inside rounded tiles. The copy under it is good; the glyph box is the generic empty-state starter.
- **Fix:** Drop the tile. Keep the heading + paragraph + `btn-quiet`.

#### 30. Icon stroke mix — **repeat 24**

- **Where:** Collapse handles `strokeWidth={2.5}` (`Shell.tsx:132`). Almost all lucide is `1.5`.
- **Fix:** `1.5` everywhere, or a `--border-width-spinner`-style stroke token used once.

#### 31. Agents dialog heading vs Custom ACP heading — **repeat 25**

- **Where:** Agents uses display `h1` inside the panel; Custom ACP uses DialogTitle `text-xl`. First screen of Agents clips Custom ACP below the fold.
- **Fix:** Sticky footer “Add ACP harness”, or one heading size.

#### 32. Inbox checkboxes are native — **repeat 26**

- **Where:** `WorkspaceHub.tsx` inbox rows. Unstyled relative to Arc selection controls.
- **Fix:** The same control language as customize switches, or a quiet ADE checkbox.

#### 33. File input has no accessible name — **repeat 27**

- **Where:** `ComposerAttachments.tsx:37–48` unlabeled `<input type="file" className="sr-only">`. Attach button has `aria-label="Attach files"` (`:111`).
- **Fix:** `aria-label="Attach files"` on the input (or `aria-labelledby` the visible button).

#### 34. Copy: “Agents (settings)” — **repeat 28**

- **Where:** `SessionView.tsx:463,468`. Awkward next to aria-label “Agents settings.”
- **Fix:** “Agents & accounts” or “Agents settings.”

#### 35. Unused Arc brand gradient and violet accent — **new**

- **Where:** `foundation.css:49–59` lavender→peach `--arc-gradient*`; `:122` / `:130` / `:141` / `:149` `#7747ff` violet maps. ADE never sets `data-accent="violet"`. `token-audit.js:36` still maps `#7747ff` → `--accent`.
- **Why it reads as slop:** ECC purple-to-blue / gratuitous-gradient inventory sitting in the kit. Harmless until someone toggles the attribute or copies the gradient into a hero.
- **Fix:** Do not use `--arc-gradient*` in ADE product UI. If accent palettes stay, document that ADE’s accent is amber-only and treat violet as dead kit.

#### 36. DialogHeader leftover (`text-center sm:text-left`) — **new**

- **Where:** `ui/dialog.tsx:57` `flex flex-col space-y-1.5 text-center sm:text-left`. Footer `:62–64` `flex-col-reverse sm:flex-row sm:justify-end`. Close `:47` `absolute right-4 top-4` Lucide `X`.
- **Why it reads as slop:** Untouched shadcn dialog chrome. ADE Agents overrides most of it (`p-0 sm:rounded-md`); homemade dialogs reinvent it. Default still waits to leak.
- **Fix:** Neutralize the primitive: left-aligned, no `space-y-1.5`, product close control, no zoom (finding 11).

#### 37. `shadow-lg` and `shadow-xl` are the same token — **new**

- **Where:** `src/styles.css:47–50` `--shadow-md/lg/xl/2xl` all map to `--shadow-floating`. Call sites still pick `shadow-lg` vs `shadow-xl` as if elevation changed (`HarnessDialog` vs `SkillImportDialog` vs `ComposerSuggestions.tsx:89`).
- **Why it reads as slop:** Authors think they are stacking elevation. They are typing synonyms. Looks inconsistent in code review; looks identical on screen.
- **Fix:** Use `--shadow-resting | raised | floating` by name. Stop implying a four-step Tailwind shadow scale.

#### 38. File thumbs use `7px` / `3px` radius as texture — **repeat 4** (type/radius slice)

- **Where:** `FileThumb.tsx:27` `rounded-[3px]`; `:104` `text-[7px]`; `:133` `text-[8px]`; `MediaTab.tsx:24` `rounded-[6px]`.
- **Why it reads as slop:** Below the type scale on purpose, but the radii are three more one-offs next to `--radius-xs` (6px) / `--radius-workspace-4`.
- **Fix:** If texture type is intentional, a `--text-thumb` token and `--radius-xs`. Do not keep arbitrary `[7px]` / `[3px]`.

---

## What is *not* slop

Worth stating so the next pass does not “fix” ADE into a generic dashboard.

- **Empty home** is specific, local-first, and flat. Screenshot: [`light-empty-home.png`](./slop-check-2026-12-09/screenshots/light-empty-home.png) — “A quieter place to build.” No gradient, no eyebrow, one primary action.
- **Warm paper / ink / amber** is a real palette, not purple-blue SaaS.
- **Geist + Inter + IBM Plex Mono** is a voice.
- **Dark theme** on the web is complete (`data-theme` + `ade-theme`), not a half-tinted light sheet.
- **Status dots + labels** (StatusPill) do not rely on colour alone when a word is present.
- **Custom ACP empty copy** (aside from the icon tile) is concrete: stdin/stdout, argument array, never a shell.

---

## Dimension notes (Mode 2)

Each dimension: score, examples with `file:line`, fix.

### 1. Color consistency — 7/10

- **In-system:** `:root` semantic set in `src/styles.css:118–181` (light) and `:183+` (dark). Workbench amber/teal/danger. Host editor / deck stay dark in both themes.
- **Off-system:** Host Terminal theme object `HostTerminalPane.tsx:71–80` and classes `:320,329,331` (`#171715`, `#e9ece3`, `#e1ad61`, `#8dc4b7`, `text-white/50`). Shell alert `Shell.tsx:698` `bg-[#282320]`. Browser annotation `BrowserSurface.tsx:1133` `#ff3b30`; capture `useBrowserCapture.ts:124` `#2563eb`. Agent logo brand fills in `AgentLogo.tsx` are marks, not UI chrome.
- **Fix:** Terminal → `--color-terminal-*` already in `src/tokens.css:67–102`. Annotation red/blue → `--danger` / a `--color-agent-pointer` token. Promote TSX raw colour to an audit error.

### 2. Typography hierarchy — 7/10

- **In-system:** `heading-display` (`styles.css:259–264`), `label-mono`, `label-section`, Arc `--text-xs`…`--text-5xl`, extra workbench `text-3xs` / `2xs` / `caption` / `ui`.
- **Off-system:** `text-[7px]` / `[8px]` / `[15px]` / `[28px]` (token-audit). `font-semibold` / `font-bold` (finding 18). Processes eyebrow (finding 25). Skill dialog titles `text-[15px]` sit between `text-sm` and `text-ui`.
- **Fix:** Map 15px → `text-ui`; 28px → `text-2xl` or `--text-workshop-h2`; 7px → a named thumb token or drop.

### 3. Spacing rhythm — 6/10

- **In-system:** `--space-1`…`--space-24` (4px grid). `btn-xs|sm|md` heights 24/28/36.
- **Off-system:** Twenty `--space-px-*` values; `h-10.5`; `min-w-[720px]`; `max-h-[90vh]`; `--size-hit-collapse: 20px`.
- **Fix:** Finding 8. Do not add more `--space-px-*`.

### 4. Component consistency — 4/10

- Buttons: finding 3.
- Overlays: finding 9.
- Tabs: shadcn `ui/tabs.tsx:15,30` (`bg-muted p-1 … data-[state=active]:shadow`) used by Add project; `SectionTabs` underline/glide; `RightPaneTabs` ink underline. Arc `SegmentedControl` for in-pane filters. Three (four if you count segmented) peer-nav languages.
- **Fix:** SegmentedControl for in-pane filters; one tab primitive for peer panes; SectionTabs stays route nav. Delete or restyle shadcn Tabs to match SectionTabs.

### 5. Responsive behavior — 6/10

- **Works:** TopBar collapses workspace links to icons; right-pane tab labels hide under `@[26rem]`; Custom ACP form `w-[calc(100vw-2rem)]`.
- **Breaks:** Picker `min-w-[720px]` (finding 5). Section tabs clip (finding 16). 404 `min-h-screen` inside the shell (finding 17).
- **Fix:** Those three. Do not treat the desktop-only picker as acceptable for a local tool that already has a phone top bar.

### 6. Dark mode — 8/10

- **Works:** `data-theme="dark"` remaps ink/paper/amber/teal. Baseline screenshots of home and Agents in dark look like the same product, not inverted grey.
- **Gap:** Desktop `App.tsx:22–28` OS-only. Host Terminal hex does not follow theme (always `#171715`). `text-white/50` in the terminal header ignores tokens.
- **Fix:** Terminal tokens on both themes. Desktop theme switch or a documented OS-only exception.

### 7. Animation — 6/10

- **Earned:** `animate-pulse-soft` on live status; TextShimmer while thinking; GlideIndicator on tabs; press scale on `btn-*` with reduced-motion off.
- **Gratuitous / off-system:** shadcn zoom/slide (finding 11); `animate-rise` on every `card-panel` in FilesHome; `motion-safe:animate-ping` on AgentCursor (`AgentCursor.tsx:72`); pulse period not a duration token (finding 28).
- **Fix:** Finding 11 first. Reserve `animate-rise` for first paint of a pane, not every card.

### 8. Accessibility — 5/10

- Contrast: baseline probe did not fail sampled pairs; `--dim` on paper is the risk pair and is documented as AA.
- Focus: fail (finding 1).
- Hit targets: fail (finding 2).
- Names: file input unlabeled (finding 33); thinking concatenation (finding 14).
- Keyboard: Radix traps focus; HarnessDialog window Escape races Agents.
- **Fix:** Findings 1, 2, 14, 33. Pick one overlay primitive so Escape has one owner.

### 9. Information density — 8/10

- Workbench is dense and mostly even: conversation list, composer, cards.
- Crowding: Agents dialog + Custom ACP below the fold; picker five columns of similar weight; 404 + full browser chrome.
- **Fix:** Findings 5, 9, 17, 31. Density is a strength; crowding is the failure mode.

### 10. Polish — 7/10

- **Strong:** empty home; Custom ACP empty/error sentences; hover on rows; StatusPill; theme veil considered.
- **Weak:** 404 copy; Markdown asterisks; nested Install; TokenGate unlock card; native checkboxes; em-dash titles.
- **Fix:** Findings 9, 15, 17, 26, 32. Copy the empty-home pass, not the 404 pass.

---

## Counts

| | This slop check | Baseline 28 |
|--|----------------:|------------:|
| High | 6 | 6 |
| Medium | 19 | 14 |
| Low | 13 | 8 |
| **Total** | **38** | **28** |
| Overlap with the 28 | **28** (all still present) | — |
| New | **10** (findings 11, 12, 23, 24, 25, 29, 35, 36, 37, plus the 404 *copy* on 17) | — |

Finding 17 is tagged **repeat 15 + new copy**: the shell-sharing 404 was numbered; the stock sentence was not.

New IDs: 11 shadcn motion, 12 glass, 23 tracking-widest, 24 error-route vocabulary, 25 processes eyebrow, 29 icon tile, 35 unused Arc gradient/violet, 36 DialogHeader leftover, 37 shadow-lg/xl alias, 17-copy generic 404 sentence.

---

## Methodology

Followed ECC `design-system` SKILL.md exactly:

1. **Mode 2 Visual Audit** — score 10 dimensions 0–10 with examples and `file:line` fixes.
2. **Mode 3 AI Slop Detection** — the seven tells, then off-system / generic-AI leftovers those tells imply (shadcn zoom, glass, icon tiles, scaffold 404 copy, unused purple).

Also compared every row to [`audit-2026-12-09.md`](./audit-2026-12-09.md).

- `npm run token-audit` — 0 errors, 41 warnings (fresh this run).
- Static review of `src/tokens.css`, `src/styles.css`, `src/components/arc/` (including `foundation.css`), `src/components/ui/`, `src/components/ade/` (screens + dialogs), `scripts/token-audit.js`, `desktop/renderer/`.
- Screenshots reused from the 2026-12-09 throwaway fixture (UI only). Not copied: frames that showed local fixture filesystem paths.
- Skill install (`npx skills add https://github.com/affaan-m/ecc --skill design-system`) was used as a scratch read, then deleted. It is not in this PR.
- No source code changes. Do not merge this PR as a substitute for the 28-finding fix branch.

---

## Screenshot index

| File | What it shows for this check |
|------|------------------------------|
| [`light-empty-home.png`](./slop-check-2026-12-09/screenshots/light-empty-home.png) | Not slop: specific empty home, one action, no gradient. |
| [`light-404.png`](./slop-check-2026-12-09/screenshots/light-404.png) | Generic 404 copy inside the shell + “No preview yet.” |
| [`light-harness-install-dialog.png`](./slop-check-2026-12-09/screenshots/light-harness-install-dialog.png) | `rounded-2xl` Install nested on `sm:rounded-md` Agents. |
| [`light-agents-custom-acp-section.png`](./slop-check-2026-12-09/screenshots/light-agents-custom-acp-section.png) | Lucide-in-tile empty state; otherwise good copy. |
| [`light-harness-picker.png`](./slop-check-2026-12-09/screenshots/light-harness-picker.png) | Five-column `min-w-[720px]` picker. |
