# Desktop shell engine for ADE: research notes (2026-12-02)

Method: WebFetch/WebSearch of primary sources on 2026-12-02. Items marked (inference) or (unverified) are not stated by a source. Install size and idle RAM figures were NOT found in primary sources; treat any number as unmeasured (measure a spike before deciding).

## Versions found
- Electron v45.6.0 (latest, 2026-12-02): Chromium 156.0.8078.114, Node 24.23.0. https://github.com/electron/electron/releases
- Electron 45.0.0 released 2026-10-21 (Chromium 156, Node 24.22). Electron 42 is already end of support, so roughly 3-4 majors are supported; ~8-week cadence. Sync safeStorage methods deprecated, removed in 46. https://www.electronjs.org/blog/electron-45-0
- Tauri 2.13.0 (2026-11-28), wry 0.58, WebKitGTK GTK3 only. https://github.com/tauri-apps/tauri/releases
- Tauri CEF: `tauri-runtime-cef` v3.0.0-alpha.7 (2026-11-06), CEF 154.5.0; lives on Tauri v3 line, runtime decoupled from `tauri` crate (PR #15985, merged 2026-09-06 into feat/cef). Still alpha. https://github.com/tauri-apps/tauri/releases/tag/tauri-runtime-cef-v3.0.0-alpha.7 , https://github.com/tauri-apps/tauri/pull/15985 . Not in the main `crates/` listing of tauri dev branch (https://github.com/tauri-apps/tauri/tree/dev/crates). cef-rs (bindings) lists Linux x64/arm64 supported: https://github.com/tauri-apps/cef-rs
- Wails v3.1.0 (2026-11-01), v3.0.0 (2026-10-26): GTK4 + WebKitGTK 6.0 default on Linux; GTK3 via `-tags gtk3` until 3.1 (now). https://github.com/wailsapp/wails/releases
- Electrobun: v1.18.x (cdn README 1.18.1); system webview or bundled CEF; Linux needs GTK3 + WebKitGTK 4.1 + AppIndicator + librsvg even with CEF; one pinned CEF per release, no per-project override. https://docs.electrobun.dev/electrobun/guides/compatability/ , https://framework.blackboard.sh/electrobun/guides/changelog/v1-18-0/

## Rendering engine per OS
| | Linux | Windows | macOS |
|---|---|---|---|
| Electron | Chromium 156 bundled | same | same |
| Tauri 2 | WebKitGTK 4.1 (GTK3) | WebView2 | WKWebView |
| Tauri 3 alpha + CEF | CEF 154 (Chromium) | CEF | CEF |
| Wails v3 | WebKitGTK 6.0 (GTK4) default | WebView2 | WKWebView |
| Electrobun | WebKitGTK 4.1 or bundled CEF (CEF recommended on Linux) | WebView2 / CEF | WKWebView / CEF |

## Linux perf and Wayland
- Tauri documents silent WebGL/canvas slow paths on WebKitGTK (software raster still creates a WebGL2 context; renderer string masked), NVIDIA/DMABUF blank-window and Wayland "Error 71" crashes, workarounds WEBKIT_DISABLE_DMABUF_RENDERER=1 / WEBKIT_DISABLE_COMPOSITING_MODE=1; recommends non-WebGL fallback on Linux. https://v2.tauri.app/develop/debug/linux-graphics/
- Open/old issues: low FPS with WebGL on Linux https://github.com/tauri-apps/tauri/issues/3988 ; terminal echo lag on WebKitGTK https://github.com/VoltiusApp/voltius/pull/313 (xterm.js-like workload, directly relevant); scrolling lag https://github.com/StirlingMarketingGroup/marlin/issues/23
- Single-author benchmark on Hyprland (2026-11-10): Tauri 2 / Wails v2 (GTK3 WebKitGTK) cap ~60 fps scroll on 120 Hz; Wails v3 (GTK4) reaches ~110-125 fps; Tauri/wry has GTK3 only, GTK4 wry PR open late Oct, planned for Tauri 3. WebKitGTK 2.54 (Sept 2026) moved compositor to Skia. Anecdotal, one machine. https://blog.crstian.me/en/post/2026-11-10-wails-vs-tauri-linux/
- Electron on Wayland: supported out of box since Electron 38.2, defaults to Wayland (ozone auto) since late Sept 2025; Electron 41 added CSD for frameless windows. Gaps: win.setPosition and screen.getCursorScreenPoint unsupported, win.focus varies by compositor, desktopCapturer/globalShortcut portal-dependent, no rounded corners. https://electronjs.org/blog/tech-talk-wayland (2026-03-17)
- CEF on Wayland: Phoronix 2026-05-26 reports ANGLE merged Wayland support "unblocking CEF on Wayland" (could not fetch page, 403; from search snippet only). https://phoronix.com/news/angle-merges-wayland . Implication: Tauri-CEF/Electrobun-CEF Wayland-native is recent; unverified whether the pinned CEF builds use it. Electrobun still needs GTK3 + WebKitGTK 4.1 packages even with CEF.
- Electrobun docs recommend CEF on Linux because the WebKitGTK path lacks its layer compositing.

## Remote origin safety
- Electron: context isolation, sandbox, will-navigate + setWindowOpenHandler, permission handlers per session, minimal contextBridge; per-server cookie separation via `session.fromPartition('persist:<server>')` (persistent partitions; default non-persist is in-memory). WebContentsView allows multiple servers in one window. https://www.electronjs.org/docs/latest/tutorial/security , https://www.electronjs.org/docs/latest/api/session . Mature, best documented.
- Tauri 2: capabilities/ACL scoped by remote URL (`remote.urls`), IPC off by default for remote; per-webview data directory exists (not re-verified this session, from memory: verify).
- Wails v3: final release notes disclose GHSA-2p5f-2gx8-mh8m only partly fixed: on Linux the child-frame guard cannot stop same-origin child frames reaching the native message handler. https://newreleases.io/project/github/wailsapp/wails/release/v3.0.0
- Electrobun: sandbox mode (disables RPC, events only) for remote URLs; setNavigationRules glob allow/block, default is allow if no match (needs explicit block-all); no cookie/partition docs found. https://framework.blackboard.sh/electrobun/apis/browser-view/

## Secrets
- Electron safeStorage on Linux: gnome-libsecret for GNOME/XFCE/Cinnamon/etc., kwallet5/6 for KDE, else `basic_text` (hardcoded password, effectively plaintext). Hyprland is not in the recognized DE list (inference: falls to basic_text unless `--password-store=gnome-libsecret` is passed or XDG_CURRENT_DESKTOP set). Async API uses org.freedesktop.portal.Secret / Secret Service. Check `getSelectedStorageBackend()`. Sync API deprecated, removed in 46. https://www.electronjs.org/docs/latest/api/safe-storage
- Tauri/Wails/Electrobun: no first-party keychain checked; community crates (keyring) exist (unverified).

## Notifications / tray / global shortcuts on Wayland
- Electron globalShortcut uses org.freedesktop.portal.GlobalShortcuts on Wayland (enabled by default); needs desktopName matching .desktop file; GNOME prompts, KDE silent. Hyprland's xdg-desktop-portal-hyprland supports GlobalShortcuts (from memory, unverified here). Electron 45 added Linux Notification action buttons. https://www.electronjs.org/docs/latest/api/global-shortcut
- Wails v3.1.0: tray SetTooltip, notification fixes. Electrobun: tray page exists, Linux needs Ayatana AppIndicator.

## Auto-update
- Electron: built-in autoUpdater is macOS/Windows only (Squirrel); Linux needs electron-updater (AppImage) or distro packages (docs page silent on Linux). https://www.electronjs.org/docs/latest/tutorial/updates
- Tauri: updater plugin, cross-platform (from memory, unverified). Electrobun: built-in updater page (not read).

## mDNS and spawning Node
- Electron main process is Node 24: use multicast-dns/bonjour in-process, spawn ADE via child_process/utilityProcess or reuse the bundled Node binary (ELECTRON_RUN_AS_NODE). Zero extra toolchain; the repo is already Node/TS.
- Tauri/Wails: need Rust (mdns-sd) / Go (zeroconf) code, plus shipping or locating a Node 22 binary for the local-start option (sidecar). Electrobun: Bun main process.

## Other candidates
- Electrobun credible but young; Linux CEF path still pulls GTK3/WebKitGTK deps; pinned CEF.
- Servo/Verso embedding: Verso archived (https://www.youngju.dev/blog/2026-07-17-servo-embedding-crates-io-verso-archived.en); not credible.
- Neutralino/NW.js/QtWebEngine not researched (Qt WebEngine is Chromium; heavy C++/Qt toolchain).

## Conclusion
Electron 45. Workload (xterm.js WebGL/canvas, JPEG canvas stream, CodeMirror, long transcripts) wants Chromium on Linux; Electron is the only mature Chromium option with first-class Wayland. Tauri 2 stays on GTK3 WebKitGTK; Tauri+CEF is alpha (v3.0.0-alpha.7). Wails v3 GTK4 is the best WebKit option but v3.0 is weeks old, WebKitGTK still has DMABUF/NVIDIA risk, and Go adds a toolchain. Risk with Electron on Hyprland: safeStorage basic_text fallback, portal-based global shortcuts, no window positioning, size ~tens to 100+ MB and RAM higher than WebKit shells (not measured here).
