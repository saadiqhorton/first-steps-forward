# ADE Desktop: implementation plan

> **Status:** plan approved by the user, 2026-12-02. Phase 1 is built (awaiting the user's checkpoint). Phase 3 changes how ADE
> signs in remote devices, so it waits for `docs/adr/0006-paired-devices.md` (proposed) to be
> approved.

**Goal:** an Electron app, kept in `desktop/`, that connects to any ADE (on this computer, on the
local network, or on Tailscale), shows that server's own ADE web UI, keeps several servers on a
left rail, and can start ADE on this computer. Remote servers are unlocked with one ADE password
per server, and after pairing the terminal and editor work remotely.

**Decided with the user (2026-12-02):**

- Electron only (research: `research_notes/Desktop shell engine/notes.md`).
- The app loads each server's own UI. It does not bundle ADE's UI. The only UI it ships is the
  connect screen and the rail.
- The design is workshop Option 2 (Address bar) for the connect screen and Option 6 (Server rail)
  for several servers. The rail's Home and + buttons open the Address bar
  (`artifacts/desktop-shell-workshop/`). Every control must work: no dead buttons.
- Servers come from a typed address, automatic discovery (LAN mDNS and Tailscale), and a saved list.
- One ADE password per server. It pairs a device once, the device gets its own key, and the key
  lives in the OS keychain.
- Linux (Omarchy/Hyprland), Windows and macOS.

**Out of scope:** Tauri; bundling ADE's UI; publishing to npm or app stores; buying signing
certificates; a native rewrite of ADE screens.

**Evidence:**

- `research_notes/Desktop shell engine/notes.md`: engine choice.
- `research_notes/Desktop shell engine/pairing-and-transport.md`: PAKE, TLS on one port, pinning,
  mDNS, Tailscale and safeStorage, with sources.
- Versions checked on npm on 2026-12-02: electron 45.6.0, electron-builder 26.18.0,
  @serenity-kit/opaque 1.1.0, @homebridge/ciao 1.4.1, bonjour-service 1.4.4, @peculiar/x509 3.1.0.

## Global constraints

- **AGENTS.md applies throughout.**
  - Tests that import `ade-local` set `HOME`/`USERPROFILE` to a temp dir.
  - Never touch live `~/.ade`, and never bind 3100 for tests.
  - Spawn with argv arrays through the existing helpers.
  - UI uses tokens only, and `npm run token-audit` stays clean.
- **`src/local` edits restart the dev server on :3100.** Server work happens in a git worktree on
  an alternate port, so the ADE the user is running is never interrupted.
- **`desktop/` is its own npm project**, with its own `package.json` and `node_modules`. The root
  `package.json` is the Lovable manifest and must not gain Electron. The root ESLint and
  `tsconfig` ignore `desktop/`, and `desktop/` gets its own lint and typecheck configs, run by the
  root scripts (see Phase 1).
- **Required checks before claiming any phase done:** `npm run typecheck`, `npm run lint`,
  `npm run build`, `npm test`, `npm run token-audit`, plus `npm --prefix desktop run check` once
  that exists.
- **Commits:** none unless the user asks. Never force-push, because the branch syncs to Lovable.
- **Skills to load while building:** `electron-dev`, `desktop-security-electron`,
  `electron-builder`, `playwright-best-practices` (in `.agents/skills/`).

## Architecture

```
desktop/ (Electron main process, Node)
  servers.ts         saved servers, order, last used; JSON in app userData
  discovery/         loopback probe · mDNS browse (bonjour-service) · `tailscale status --json`
  local-ade.ts       find `ade` (PATH or npx), start/stop only the ADE we started, argv arrays
  pairing.ts         OPAQUE client (@serenity-kit/opaque), cert pinning, device key
  keystore.ts        safeStorage; refuses `basic_text`, forces libsecret on Linux
  windows.ts         one BrowserWindow: shell renderer (rail + connect) + one WebContentsView per
                     server, each in its own `persist:server-<id>` session partition
desktop/renderer/    connect screen + rail (React, Vite), imports ../src/tokens.css and the
                     semantic colour tokens; no ADE app code
ADE server (src/local) additions
  GET /api/hello     public identity: ADE yes/no, name, version, pairing on/off, TLS on/off
  pairing routes     OPAQUE register (loopback only) / login (rate-limited), devices list/remove
  tls-port.mjs       TLS and plain HTTP on the same port (first byte 0x16 = TLS), self-signed cert
  mdns.mjs           advertise `_ade._tcp` only while `--remote` (@homebridge/ciao)
  guard              paired device over TLS passes the host-tools gate; shared-token path unchanged
```

**Hidden servers** keep their view alive with Chromium background throttling on, so agent state
and notifications continue. Live views are capped (default 4). The least recently used one beyond
that is unloaded and reloads when you open it, so RAM stays bounded.

## Phase 0: Decisions on paper

- [ ] **ADR 0006, "Paired devices: password, device keys, TLS on the same port".** It supersedes
  the parts of ADR 0004 it changes:
  - Host tools stop being loopback-only for paired devices over TLS.
  - The shared-token link stays for phones and browsers.
- [ ] The user approves this plan and ADR 0006.

## Phase 1: Desktop skeleton that already works locally (no server changes)

- [x] **Scaffold `desktop/`:** Electron 45, electron-vite, React 19, TypeScript, and electron-builder
  config. Add the scripts `dev`, `build`, `check` (lint + typecheck + unit tests) and `e2e`.
  Root ESLint and `tsconfig` ignore `desktop/`. Add a `desktop:check` script and list it in the
  AGENTS.md check contract.
- [x] **Security baseline from the `desktop-security-electron` skill:**
  - `contextIsolation`, `sandbox`, and no `nodeIntegration` on every view.
  - No preload on server views.
  - `will-navigate` allows only that server's origin.
  - `setWindowOpenHandler` sends external links to the OS browser.
  - Permission requests are denied by default.
  - Electron fuses on, plus a CSP on the shell renderer.
- [x] **Shell renderer:** the rail (Home, servers, +, the per-server menu with Disconnect /
  Forget this device / Remove from rail, attention badge, keyboard navigation) and the Address
  bar connect screen, ported from the workshop markup and tokens. The connect screen gets a typed
  address, recent tiles, and Start/Stop for This computer.
- [x] **Server views:** a `WebContentsView` per server in its own partition. Switching shows and
  hides views. The LRU cap is in place.
- [x] **Sign-in for now:** the existing token sign-in page works inside the view unchanged, as
  ADR 0004 describes. That is enough to use local and Tailscale-HTTPS servers right away.
- [x] **Start ADE on this computer:**
  - Find `ade` on PATH, falling back to `npx -y @dezignerdrugz/ade` only if the user confirms.
  - Spawn it with argv arrays.
  - If something already answers `/api/hello` (or the current page-title probe) on 3100, connect
    instead of starting a second one.
  - Stop only a process this app started.
- [x] **Linux:** append `password-store=gnome-libsecret` before `ready`. Read
  `getSelectedStorageBackend()`, and if it's `basic_text`, never persist secrets and say so in
  the UI.
- [x] **Tests:**
  - Unit tests (`node --test`) for address parsing, the server list, the LRU cap and the local-ADE
    detection logic.
  - Playwright `_electron` e2e against a fixture ADE on an ephemeral port with a temp `HOME`:
    connect, switch, add, disconnect, and a dead-control sweep of the rail and connect screen.
- **Built 2026-12-02 (see `desktop/README.md`).** Deferred or changed in Phase 1:
  - No attention badge: ADE's page titles are static and there is no other signal without server
    changes, so the rail shows none rather than a fake one.
  - Server views allow clipboard write and element fullscreen (both used by ADE's UI); the
    microphone (dictation) is denied for now.
  - Shell menus, tooltips and dialogs that overlap a server swap its view for a still image
    while open, because a `WebContentsView` always draws above the shell.
  - Fuses are configured in `electron-builder.yml` and only apply once Phase 5 packages the app.
- [ ] **Checkpoint:** you use it locally on Omarchy and on FLEXTOP (Windows).

## Phase 2: Discovery

- [x] **This computer:** probe loopback 3100 plus the ports ADE reports through `ade-self`.
- [x] **LAN:** browse mDNS with bonjour-service. Results are a hint only, and every hit is
  confirmed with `GET /api/hello`.
- [x] **Tailscale:** find the CLI (PATH, the macOS app bundle, `/usr/local/bin`, and the Windows
  install path, which is verified on FLEXTOP during this phase). Read `tailscale status --json`,
  keep online peers, and probe 3100 on each with a 1.5-second timeout, 16 at a time. If Tailscale
  is missing or stopped, that's handled silently.
- [x] **Server:** add the public `GET /api/hello` route (name, version, `pairing`, `tls`). It
  returns no project or session data. Advertise `_ade._tcp` with `@homebridge/ciao` only under
  `--remote`. ciao needs Node 22.12 or later, so this phase raises `engines.node` to
  `>=22.12.0`, and `runtime-contract.mjs` already accepts that form.
- [x] **Tests:** parsers and a probe against fixture servers; `/api/hello` route tests with
  `HOME` remapped; mDNS advertise and browse on loopback where CI allows it.
- Done 2026-12-03. Also: an attention badge from `/api/bootstrap` (pending approvals and dev commands) through the server's own partition, and monogram names from `/api/hello`. Open: the Windows Tailscale path isn't verified yet.

## Phase 3: Server side of the ADE password (needs ADR 0006)

- [x] **`tls-port.mjs`:** a `net.Server` with `pauseOnConnect` peeks the first byte, then hands the
  socket to `https.Server` (0x16) or `http.Server`. Upgrade handlers run on both, with a peek
  timeout. Plain-HTTP browsers keep working exactly as today on the same port.
- [x] **Certificate:** a self-signed cert generated on the first `--remote` start
  (`@peculiar/x509` on an EC P-256 key). It's stored in `~/.ade/tls/` with mode 0600 and reused
  on every start.
- [x] **`ade password`:** sets or changes the password (prompt, no echo). On the first `--remote`
  in a terminal, it's offered once. It stores an OPAQUE registration record, never the password,
  in `~/.ade/pairing.json` (0600). Changing the password keeps the devices that are already
  paired.
- [x] **Pairing routes:**
  - Registration is loopback only.
  - Login start/finish runs over TLS only. The OPAQUE `context` is the SHA-256 of the
    certificate's DER encoding, and a confirmation step derives from the TLS keying material
    (`exportKeyingMaterial`), so a man-in-the-middle with its own certificate fails.
  - Rate limit: 5 attempts per minute per address, with exponential lockout.
  - On success, the server issues a random 32-byte device key. Only its hash is stored, in
    `~/.ade/devices.json`.
- [x] **Guard (`localRequest` and the host-tools check):**
  - A TLS request with a valid device key (httpOnly Secure cookie `ade_device`, or a header for
    main-process calls) is accepted.
  - It also passes the host-tools gate.
  - The existing token and loopback rules are unchanged.
  - Devices can be listed and removed from loopback or from a paired device, and a removed device
    is refused immediately.
- [x] **ADE web UI:** a Devices section in Settings (name, paired, last seen, Remove), with the
  design read from `design/` first. `token-audit` stays clean.
- [x] **Tests:** run with `HOME` remapped, on the real library rather than mocks:
  - **Pairing:** a wrong password, the rate limit, and replay are all refused.
  - **Man-in-the-middle:** a fixture TLS proxy with its own cert must fail the confirmation.
  - **Guard:** every combination of loopback, token, device and TLS, plus device removal.
  - **Same port:** HTTP and TLS on one port, including an SSE stream and a WebSocket over TLS.
- Done 2026-12-03. Deviation, recorded in ADR 0006: the certificate is bound through OPAQUE identities, because the library has no `context` option. A security review found no auth bypass. Its five robustness findings (rate-limiter growth, revoked devices keeping open streams, half-written certificates, arrow keys in the password prompt) are fixed and tested. The suite had 985 passing tests.

## Phase 4: Desktop side of pairing

- [x] **Pairing:** when `/api/hello` reports pairing, connecting asks for the ADE password inside
  the connect screen (workshop flow). The app runs OPAQUE over TLS, pins the certificate
  fingerprint in that server's partition (`setCertificateVerifyProc`: accept only the pinned
  fingerprint; `certificate-error` always denies), and stores the device key with `safeStorage`.
- [x] **Sending the key:** the key goes into the partition's cookie jar as `ade_device`
  (httpOnly, Secure). Phase 4's first task is a spike confirming that the cookie reaches `fetch`,
  SSE and `wss://` from the loaded page. Electron's docs don't cover the WebSocket case.
- [x] **Remembered devices:** "Remember this device" off means the key is kept in memory for this
  session only. "Forget this device" deletes the key and the pin, and asks the server to remove
  the device if it can reach it.
- [x] **E2E:** pair against a fixture ADE over TLS, open a remote terminal, remove the device on
  the server and see the app ask again. A man-in-the-middle fixture must show a clear "this isn't
  the server you paired with" error.
- Done 2026-12-03. Spike result: the `ade_device` cookie alone authenticates fetch, SSE and wss, so no header fallback was needed. Tests: 83 unit and 41 e2e, including pairing against a real ADE on 127.0.0.2 and a man-in-the-middle proxy. Known limits: a certificate change is noticed on the next load, not inside an open page, and a real libsecret keyring is untested in e2e.

## Phase 5: Packaging

- [ ] **Build with electron-builder:**
  - Linux: an AppImage for every distro (electron-updater works with it) and a pacman package for
    Arch/Omarchy. Omarchy ships `fuse3` but not `fuse2`, so verify on this machine that the
    AppImage starts without `fuse2`. If it doesn't, document `--appimage-extract-and-run` and
    point Omarchy users to the pacman package. `.deb`/`.rpm` only if asked.
  - Windows: NSIS.
  - macOS: DMG.
  All builds are unsigned for now, and the README says what the first launch looks like on each OS.
- [ ] **Auto-update** via electron-updater from GitHub Releases, behind a setting. Nothing is
  published until the user asks.
- Status 2026-12-03:
  - Done: the Linux AppImage builds (127 MB). The fuses are verified, and a packaged smoke test passes. The updater is wired, off by default, and publishes nothing.
  - Open: the AppImage needs `fuse2`, which Omarchy lacks, so use `--appimage-extract-and-run`. The pacman target needs `libxcrypt-compat` on the build machine. The Windows build needs Wine or a Windows machine, and the DMG needs a Mac. Nothing is signed. The packaged app still accepts `--remote-debugging-port` (Chromium flag, not an Electron fuse), which matters only for a same-user local attacker.

## Risks and how this plan handles them

| Risk | Handling |
| --- | --- |
| Our certificate-to-PAKE binding is a custom construction on a WASM library maintained by one person (pentested, with the underlying Rust crate audited) | The ADR spells out the construction; man-in-the-middle and replay tests; the library is pinned to an exact version; the existing token path stays as a fallback |
| Electron's docs don't say how cookies behave on `wss://` | Phase 4 opens with a spike; the fallback is a header via `onBeforeSendHeaders` |
| Hyprland keyring or portal gaps | Force libsecret; never persist under `basic_text`; global shortcuts are not in v1 |
| `src/local` edits restart the user's ADE | Server work happens in a worktree on another port |
| Windows firewall or macOS local-network prompts for mDNS | mDNS is a hint only; typed addresses and Tailscale still work |

## Open questions for the user

1. ~~App name~~: **ADE Desktop** (confirmed 2026-12-02).
2. ~~Phones and browsers~~: keep the current sign-in link, with no change for them (confirmed
   2026-12-02).
3. ~~Linux package~~: an AppImage for all distros plus a pacman package for Omarchy (Phase 5).
