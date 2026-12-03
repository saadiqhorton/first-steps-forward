# ADE Desktop workshop

A static comparison page for a proposed **ADE Desktop** app: an Electron window that
connects to any ADE, local or remote, and shows that server's own ADE web UI. It offers to
start ADE on this computer when it isn't running. Remote servers are protected by an
**ADE password**; the app asks once and then remembers the device (a device key, never the
password). The same machine needs no password.

Open `index.html`, or run the rendered check from the repo root:

```bash
node artifacts/desktop-shell-workshop/tools/check.mjs
```

The check serves this folder (and `src/` read-only for the token imports) on a free port,
loads the overview and every option in both themes at 1440 width, runs the central
interaction in each (connect with a password in 1-4, switch servers in 5-8), both Part B
scenarios, window chrome, reduced motion, label alignment at 90% zoom, a lint of the mock
CSS (tokens only, no gradients, glows, emoji or tracked uppercase), a token check (every `var(--x)`
in `shared.css`, `workshop.js` and `options/*.js` must exist in `src/tokens.css`, `foundation.css` or
`src/styles.css`; the light and dark colour copies must equal its `:root` and dark blocks; `icons.js`
must match `lucide-react`) and console errors. It also writes `shots/compare-real-vs-mock-light.png`
and `-dark.png`: a real ADE screenshot next to Option 5's connected view. The token check accepts names
from the `@theme` block of `src/styles.css` too (`--text-ui`, `--text-caption` live only there).
Screenshots go to `shots/`; the browser profile goes to the repo's `test-tmp/` and is deleted.

## The eight directions

Part A: Connect screen (the home screen)

| # | Name | Shape | Tradeoff |
| - | ---- | ----- | -------- |
| 1 | Launcher | One centred column: address field, then This computer / On your network / On Tailscale / Saved as rows | Everything is on one scannable list, but a long network list pushes Saved below the fold |
| 2 | Address bar | One large input; focus opens grouped suggestions; recent tiles below | Fastest for people who know where they're going, but nothing is discoverable until you focus the field |
| 3 | Split | Large This computer card (Start/Stop, port, log tail) beside Other machines | Starting ADE gets the room it deserves, but a second column is busier when you only want a remote |
| 4 | Cards | Grid of server cards plus an Add server card; password in a dialog | Each server's facts at a glance, but most space per server |

Part B: Working with several servers (This computer, home-server, FLEXTOP connected; home-server has an agent waiting)

| # | Name | Shape | Tradeoff |
| - | ---- | ----- | -------- |
| 5 | Server tabs | Tab strip in the title bar; + opens the connect screen | Every server and its state visible at once, but names compete for title-bar room |
| 6 | Server rail | Narrow left rail of monograms with status and attention dots, Home on top | Scales to many servers, but monograms need hover and it costs a column |
| 7 | Switcher | One server at a time; title-bar pill opens a quick-switch menu (Ctrl+K) | Calmest, ADE gets all the width, but other servers are out of sight until opened |
| 8 | Windows | One OS window per server on a mock desktop, plus a small launcher window | Uses OS window management, but attention is spread across windows and the launcher |

## Shared behavior (identical in all eight)

Engine in `workshop.js`: sample servers; Start ADE (Not running, Starting… for about 2 s with a
short log, Running); connect with the password step (Remember this device on by default, wrong
password gives an inline error, Enter submits, Esc cancels); remembered devices connect without
asking again; typed addresses (any address containing `99` fails with the exact message from the
brief, others reach the password step); Retry on offline servers (stays offline); a quiet version
note for FLEXTOP; the simplified ADE UI per server (different project and session names); the
attention signal and Approve; Reconnecting… with Retry now.

## Controls

Theme (light/dark; the page follows), Window chrome (macOS traffic lights, Windows buttons,
Linux Hyprland with no decorations), Scenario for Part B (Normal, Agent waiting elsewhere,
Server went offline), Size (100% / Fit) and Reset. Reset rebuilds the option, clearing drafts,
timers and animations; each option's state is isolated. Hash routes: `#3` (or `#option-3`).

Mock rules, also written in the controls: the password for every remote is `harbor`; an address
with `99` fails. Scenarios: *Agent waiting elsewhere* adds a second signal on FLEXTOP after 2.5 s;
*Server went offline* starts on home-server, drops it after 1.5 s, and recovers after about 12 s or
on Retry now.

## What's mock

Everything. No network call, keychain, password store or process start exists on the page. The
discovery, the start, the password check and the reconnect are timers. The mock draws a visible
keyboard focus ring with `box-shadow`, because ADE's foundation removes outlines; the product
decision is unchanged.

## Files

```
index.html          page chrome, overview, close-ups, option view, controls
workshop.css        workshop page styles (outside the mock)
shared.css          ADE tokens and mock atoms (inside the mock)
workshop.js         sample data, engine, shared parts, shell
options/option-N.js one direction each, scoped under .opt-N
icons.js            lucide paths, generated
tools/gen-icons.mjs writes icons.js from lucide-react
tools/check.mjs     rendered check + lint + token check + screenshots
shots/              check output
```

## Mock part to ADE component

Class and style recipes are copied from the source; Tailwind utilities are translated to plain
CSS with the same tokens. Icons are the real lucide paths, generated into `icons.js` from the
`lucide-react` package ADE uses (`node tools/gen-icons.mjs`).

| Mock part | ADE component | Source |
| --------- | ------------- | ------ |
| Top bar: ADE wordmark, Inbox, Luna with dot, project tabs with monogram, +, Projects, settings, theme | TopBar, ProjectsMenu, ThemeSwitch (icon only) | `src/components/ade/TopBar.tsx`, `ProjectsMenu.tsx`, `src/components/arc/theme-switch/theme-switch.tsx` |
| Section tabs (Conversations, Files, Workflows, Skills, Processes) and the needs-you count | SectionTabs | `src/components/ade/SectionTabs.tsx` |
| Conversations rail: title with +, search, rows, footer | ConversationList | `src/components/ade/ConversationList.tsx` |
| All / Needs you / Working / Unread | SegmentedControl with the FILTER_CONTROL overrides | `src/components/arc/segmented-control/` |
| Status in rows, session header, servers (Not running, Running, Offline) | StatusPill | `src/components/ade/StatusPill.tsx` |
| Session header, thread cards, Stop / Reopen | SessionView, SessionMessage | `src/components/ade/SessionView.tsx`, `SessionMessage.tsx` |
| Composer: model chip, branch, tools, amber send | Composer | `src/components/ade/Composer.tsx` |
| Right pane tabs Activity / Diff / Browser / Terminal / Processes | RightPaneTabs | `src/components/ade/RightPaneTabs.tsx`, `rightPaneTabs.ts` |
| Buttons (btn-xs, btn-sm, btn-md; amber and quiet) | styles.css utilities | `src/styles.css`, `design/components/button.md` |
| Address, password and search fields | ConversationList search input recipe | `ConversationList.tsx` |
| Password step as a dialog (Option 4) | Dialog | `src/components/ui/dialog.tsx` |
| Switcher menu (Option 7) | DropdownMenu content and items | `src/components/ui/dropdown-menu.tsx` |
| Server tabs (Option 5) | TopBar project tab and the RightPaneTabs close button | `TopBar.tsx`, `RightPaneTabs.tsx` |
| Attention count | SectionTabs needs-count recipe | `SectionTabs.tsx` |
| Server rows, cards, panels | card-panel utility | `src/styles.css` |

Simplified, not copied: the Approve card (PermissionRequestCard has more states), the Activity list
(ActivityPanel), the right pane's other tabs, and the pulse amber dot for Reconnecting (StatusPill has no
amber pulse). Marked **new**, with no ADE counterpart: the Electron title bar, macOS traffic lights, Windows
buttons and the Linux border; the server rail and its monograms (Option 6); the quick-switch filter field and
Ctrl+K (Option 7); the mock desktop and launcher window (Option 8); the connect screen layouts (Options 1-4);
the inline password step in Options 1-3.

## Decision (2026-12-02)

The user chose **Option 2, Address bar** for the connect screen and **Option 6, Server rail** for working
with several servers. Option 6 hosts Option 2's connect screen: Home and + on the rail open it inside the
window, and it is the same code (`WS.addressBar` in `options/option-2.js`, rendered by both options), not a
copy. Connecting from it adds the server to the rail and switches to it. Option 2 on its own is unchanged.
The other six options are kept as they were, with their numbers.

Every control in Options 2 and 6 does something in the mock, including the mock ADE inside each window
(top-bar Inbox, Luna and project tabs, section tabs with placeholders, conversation search, filters and
rows, right-pane tabs, composer send, model menu, Approve and Not now, Stop, Reopen, theme). Where a control
can't work in a mock it says so with a toast (settings and adding a project open in the server's own ADE). The
mac and Windows window buttons show a toast. Forget this device and Remove from saved or from the rail ask
first, in an in-page Dialog. `tools/check.mjs` enumerates every visible control in both options across about 26
states each, activates it after a Reset, and fails on any that changes nothing (disabled, read-only, covered and
already-current controls are exempt).

## Recommendation

**Build Option 2 for the connect screen and Option 6 for several servers, as decided.** Composing them showed
the Address bar needs very little on its own and slots into the rail's main area unchanged; the one addition
it needed for the rail was an Open state for servers that are already connected, so a suggestion or a recent tile
switches instead of reconnecting. The things to watch when building for real: the rail has no room for a server
name, so the tooltip and the Menu or right-click path matter; and the address bar hides discovery until it is
focused, so keep the This computer row and the Recent tiles visible below it.

For reference, the earlier recommendation before the decision was Launcher (1) with Split's Start ADE card (3),
and Server tabs (5) with the Switcher's Ctrl+K menu (7); both are still in the workshop to compare.
