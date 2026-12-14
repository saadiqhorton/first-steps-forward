# FSF Desktop internals

How FSF Desktop works inside: window and views, updates, discovery, pairing, dictation and the security model. For setting up, running and building the app, see [Desktop development](../desktop.md). For installing and using it, see [desktop/README.md](../../desktop/README.md).

## Updates in detail

Two things update from the info button in the title bar (**About / Updates**): FSF Desktop
itself, and the FSF servers it's connected to.

**This app.** "Check for updates automatically" is on by default: the app looks at start and every
6 hours, and "Check now" looks whenever you press it, even with the setting off (switch it off in
the same panel; it is saved in `settings.json` in the user data folder). The flow is: **Version
X available** with its release notes, **Download** (with a progress bar), **Restart to update**.
Nothing downloads or installs without a click. An AppImage started with
`--appimage-extract-and-run` restarts into the new version the same way. If the AppImage's file
name has a version in it, the update replaces it with the new version's file name, so point any
launcher at a name without a version (for example `FSF-Desktop.AppImage`).

- *Where updates come from* is one place: `publish` in `electron-builder.yml`, which
  electron-builder bakes into the app as `resources/app-update.yml`. It is GitHub Releases of
  `saadiqhorton/first-steps-forward`, a public repository, so no token is in the app. The
  **Desktop release** workflow creates those releases when a version tag is pushed (see
  [Desktop development](../desktop.md#releases)). Until a release exists a check finds nothing.
- *Runtime override*, for other hosting or a fork: `updateSource` in `settings.json`, or the
  environment variable `FSF_DESKTOP_UPDATE_URL` (it wins). Either is an **https generic feed**
  (`latest.yml`, `latest-linux.yml`, `latest-mac.yml` and the installers on any static host,
  exactly what `electron-builder --publish never` writes into `release/`), or `github:owner/repo`
  for another public repository. Plain http is refused. Any source other than the built-in
  GitHub one is confirmed once per host in the About panel ("Updates will come from <host>"), and
  nothing is checked or downloaded before that; the answer is kept in `settings.json`
  (`confirmedFeeds`). Test switches (`FSF_DESKTOP_E2E=1` and friends) do nothing in a packaged
  app. If the build carries no source at all the
  panel says "No update source configured."
- *Install types.* The Linux AppImage, the Windows installer and a **signed** macOS app update
  themselves (macOS builds a `zip` next to the `dmg` for this). An unsigned macOS app can't (macOS
  only updates signed apps; the app checks with `codesign` and says so). An AUR/pacman install says
  "Installed with pacman: update with Omarchy's Update (or `yay -Syu`)"; a development build says to `git pull`.
  Those show no update buttons.

**Servers.** Each server you're connected to is asked `GET /api/update` (through its own session,
so its sign-in cookie, or a paired device's key over the pinned certificate, rides along) at
connect, every 6 hours and on "Check now". When it has something newer, its rail item gets a small
amber marker, "Update available: ..." in its tooltip, an **Update FSF on <server>** entry in its "..."
menu and a row under "FSF servers" in About / Updates. The server does the update
(`src/local/self-update.mjs`, route `src/local/routes/update.mjs`, a host tool: only that computer or
a paired device over TLS, the link's token alone gets 403), by install type:

- **Global npm install:** `npm install -g @dezignerdrugz/first-steps-forward@<latest>` (checked by starting it, with the
  old version put back if it doesn't start). A **project-local** install gets `npm install` inside its project.
- **Git checkout** (`node scripts/start-local.mjs`, `npm run dev`): shows "3 new commits" and updates with
  `git pull --ff-only`, then `npm ci` only if `package-lock.json` changed, then `npm run build`. It is
  **refused** (real reason shown, no button) if the tree has uncommitted changes, the branch has no upstream, it has
  local commits the upstream lacks, or a merge or rebase is in progress. Nothing is ever stashed, merged, rebased,
  checked out or forced, because the repository may be connected to Lovable. If a step fails, `git reset --hard`
  puts back the old commit only because this update moved HEAD from a verified clean tree; dependencies and the old
  build are redone.
- **npx:** nothing to install; it says the next launch fetches the latest.

Then FSF restarts once no agent is working: "Installing...", "Updating... FSF will restart when agents are idle",
"Reconnecting...", "Updated to 0.1.18". Only an FSF started with the `fsf` command can restart itself.
A checkout started with `node scripts/start-local.mjs` (or any FSF with no launcher) can't, so it says
"Updated to <commit>. Restart FSF to finish: `cd ... && node scripts/start-local.mjs`"; for This computer, **Restart FSF**
appears when this app started that FSF.

**With Customize.** If the server has kept Customize changes, the update hands off to Customize's own updater
instead of just swapping versions: the new base is installed, Customize re-applies each kept change onto it (its agent,
its checks), and FSF restarts into the customized new version only once that worked. If a change can't be re-applied the
row says **Update needs you on <server>** (and the rail marker turns red) with Customize's own choices: **Let the agent
try again** (with the agent harness and model you pick from that server's own list; greyed-out agents say why, and the
original agent is the default), **Update without it**, and **Stay on <version>** (the previous npm version is put back).
They call Customize's `/api/customize/update/retry|skip|stay`. For a git checkout: Customize copies the source at the
checkout's HEAD and only re-applies when `package.json`'s version went up, so after a pull that doesn't bump it there is
nothing to re-apply, and a restart runs your kept build until a version bump lands. A checkout user who never set up
Customize is unaffected.

An FSF older than this feature, or a server that doesn't trust this device (token only, no pairing), shows no marker.

## Tests

```sh
npm run check   # eslint + tsc (main/preload and renderer) + node --test unit tests
npm run e2e     # build, then Playwright _electron tests
```

From the repo root, `npm run desktop:check` runs `check`. `npm run token-audit` also audits
`desktop/renderer` CSS and TSX.

The update e2e tests run the real electron-updater against a generic feed on an ephemeral port
(`test/fixtures/update-feed.ts`; `FSF_DESKTOP_E2E=1` with `FSF_DESKTOP_UPDATE_URL`, and
`FSF_DESKTOP_E2E_INSTALL=appimage` to run as an AppImage) with only the final quit-and-install
stubbed and counted; `e2e/server-updates.spec.ts` runs a fixture server answering `/api/update`.

Unit tests (`test/`) cover address parsing, the saved-server store, the live-view cap, finding
`fsf` on PATH (including Windows PATHEXT), the "is it FSF?" probe (hello first, title fallback),
starting/stopping a fake `fsf`, `tailscale status --json` parsing (real-shaped fixture), finding
the Tailscale CLI, the discovery registry and stale rules, de-duplication, rail monograms and the
attention count, against real HTTP fixture servers on ephemeral ports. The e2e tests (`e2e/`) launch the
built app headless (`--ozone-platform=headless`) with HOME, USERPROFILE, the XDG folders,
TMPDIR and userData all under the repo's `test-tmp/`, `--password-store=basic` (so the
system keyring is never touched) and an ephemeral local port. They never use port 3100.
The pairing e2e (`e2e/pairing.spec.ts`, `e2e/dead-controls-pairing.spec.ts`) runs against a
**real FSF**: `node scripts/start-local.mjs` from this repo (so run `npm run build` at the repo root
first; the tests say so if `.output/` is missing), with its own HOME under `test-tmp/`,
`FSF_HOST=127.0.0.2` (not loopback to FSF, so it answers TLS, yet unreachable from the network),
a random `FSF_TOKEN` and an ephemeral port. The password is set with FSF's own `fsf password`
code (`src/local/password-cli.mjs`, injected prompts). A TLS man-in-the-middle fixture
(`e2e/mitm-proxy.ts`) with its own certificate sits in front of it for the impostor cases. The unit
tests for pairing run the server's own `src/local/pairing.mjs` in process, so the client is tested
against the real OPAQUE, HKDF and AES code, not a copy. `FSF_DESKTOP_TEST_KEYRING=ok|none` (E2E
only) swaps the OS keyring for a test one (`none` behaves like Linux's `basic_text`).
"Start FSF" runs a fake `fsf`/`npx` placed first on PATH. Discovery e2e uses a fake `tailscale`
first on PATH that prints status JSON pointing at fixture servers, and an env-gated fake mDNS
browser (multicast in CI is unreliable). Those switches (`FSF_DESKTOP_FAKE_MDNS`,
`FSF_DESKTOP_TAILSCALE_PORT`, `FSF_DESKTOP_TAILSCALE_CLI=none`, `FSF_DESKTOP_ATTENTION_MS`) are
honored only with `FSF_DESKTOP_E2E=1`. Screenshots land in
`test-results/screens/`.

## How it works

- **One window.** The shell renderer (rail, title bar, connect screen) plus one
  `WebContentsView` per server, each in its own `persist:server-<id>` session partition.
  Switching servers shows and hides views and keeps their state. At most 4 stay loaded; the
  least recently used one beyond that is unloaded and reloads when you open it.
- **Server rail**: Home, servers (monogram, status dot, name tooltip on hover
  or keyboard focus, arrow keys), + and a menu per server (right-click, the Menu key or the …
  in the title bar): Disconnect, Forget this device, Remove from rail. Destructive items ask
  first. Disconnected servers stay dimmed and reconnect when selected.
- **Connect screen**: a typed address with grouped suggestions (This
  computer, On your network, On Tailscale, Saved), arrow keys, Enter and Esc; the This computer row; Recent tiles with a …
  menu (Forget this device, Remove from saved).
- **Addresses.** A bare IP or host becomes `http://<host>:3100`; host:port and http/https URLs
  are kept. Before adding, `GET /` must serve an HTML page titled FSF (FSF's own rule in
  `src/local/fsf-self.mjs`).
- **Sign-in is FSF's own** (ADR 0004): a remote FSF that needs its token shows its unlock screen
  inside the view, and a pasted `…/?token=…` sign-in link works as the address. The token is
  used for that first load only and never saved. **Forget this device** clears that server's
  partition (its sign-in cookie and site data).
- **Saved data:** `servers.json` in userData holds id, name, origin, last used, rail order and
  whether it's on the rail. No secrets.
- **Start FSF on this computer.** If FSF already answers on 127.0.0.1:3100 it connects instead.
  Otherwise it finds `fsf` on PATH and runs `fsf --port 3100` (argv array, no shell). With no
  `fsf`, it offers `npx -y @dezignerdrugz/first-steps-forward` only after an in-app confirm. Failures show the
  exit code and the last lines of output. Stop only stops a process this app instance started;
  quitting leaves it running, since an agent may be mid-turn. Its output goes to
  `<userData>/logs/local-fsf.log`.
- **Security.** Every web contents has `contextIsolation`, `sandbox`, no `nodeIntegration` and
  no `<webview>`. Server views get one narrow preload, for speech only (see **Dictation**
  below); everything else about them is unchanged. Their main frame stays on the server's origin;
  other http/https links open in the OS browser, and nothing opens an in-app window. Server
  permissions are denied except clipboard write, element fullscreen and the microphone (audio
  only, that server's own origin; see **Dictation**).
  The shell is served from an `fsf-shell://` scheme with a strict CSP, its preload exposes one
  small typed API, and the main process checks the sender and payload of every IPC message.
  Electron fuses are set in `electron-builder.yml` and apply to packaged builds.
- **Title bar.** macOS: hidden-inset traffic lights. Windows: `titleBarOverlay`, with caption
  colours computed from FSF's tokens. Linux: the native frame (Hyprland draws none).

## Discovery

- **Probe.** Every candidate is confirmed with the public `GET /api/hello`
  (`{ fsf: true, name, version, pairing, tls }`, 1 request, short timeout). A 404 or 401 there
  (an older FSF) falls back to the page-title probe. A server's `name` is its rail name and
  monogram; `name` + `version` + address recognise the same server found twice.
- **This computer** probes 127.0.0.1:3100 (the local port), and saved servers on other
  localhost ports are re-probed for their name and version on each scan.
- **On your network** browses `_fsf._tcp` with `bonjour-service` 1.4.4 (exact version) in the
  main process. A hit is only a hint until the probe confirms it; entries show name, address
  and version, update live, and drop on goodbye or after 60 s without confirmation. Blocked
  multicast or any browse error is silent in the UI and logged once.
- **On Tailscale** finds the CLI (PATH with PATHEXT, `/Applications/Tailscale.app/Contents/MacOS/Tailscale`,
  `/usr/local/bin/tailscale`, `C:\Program Files\Tailscale\tailscale.exe`), runs
  `tailscale status --json` (argv array, 5 s timeout), uses it only when `BackendState` is
  `Running`, keeps peers with `Online: true`, and probes `http://<first TailscaleIP>:3100` and
  `https://<DNSName>` (a `tailscale serve` share) with a 1.5 s timeout, 16 at a time. A missing
  or stopped Tailscale hides the group; it isn't an error. The Windows install path is unverified.
- **Only while you're on the connect screen.** Discovery starts when Home shows (and stops
  when you open a server or minimize), rescans on window focus and every 60 s, and stops the
  mDNS socket meanwhile. Nothing scans while you work in a server.
- **De-duplication.** One server found by LAN, Tailscale and saved shows once: Saved wins,
  then On your network, then On Tailscale. This computer's own advertisement is hidden.
- **Rail monogram.** The server's hello name, else its host: first letter, or `#` plus the last
  octet for an IP (`#40`), never a bare digit.
- **Attention badge.** The amber count on a rail item is the number of sessions with a pending
  approval, read from the server's own `GET /api/bootstrap` (`sessions[].pendingPermissions` /
  `pendingDevCommand`, the same fields FSF's UI counts) through that server's session partition,
  so its sign-in cookie rides along. It polls every 30 s, only servers you're connected to but
  aren't viewing; a signed-out or unreachable server shows nothing.

## Pairing

ADR 0006 is the reference. When a server's `GET /api/hello` says `tls` and `pairing`, connecting
opens the **FSF password step** inline under the address bar instead of the token sign-in. A
server with no password (or an older FSF without hello) keeps the token sign-in unchanged.

- **The certificate is read from the TLS socket.** The main process opens a bare `tls.connect`
  to the same host and port, takes `getPeerCertificate(true).raw` and hashes it (SHA-256, hex).
  The step shows its first 8 groups of 4 hex ("Compare with Settings → Devices on that
  computer"). Hello's own `fingerprint` is never trusted; it only words an error.
- **Login is OPAQUE** (`@serenity-kit/opaque` 1.1.0, exact, the same version as the server; it
  runs in the main process) with identities `{ client: "fsf", server: <that fingerprint> }`. An
  impostor's certificate changes the server identity, so the proof fails on the client and
  `/api/pair/finish` is never sent. OPAQUE cannot tell that from a wrong password, so if hello
  announced a different certificate the step says "This isn't the server it says it is".
- **Every pairing request is pinned.** `main/pairing/tls.ts` hands a request its socket only
  after the SHA-256 of the certificate on it equals the fingerprint the user was shown (Node's
  own check can't do this: the certificate is self-signed, and Electron's BoringSSL won't take a
  self-signed leaf as a trust anchor). Nothing is written to a socket before then.
- **The sealed device key** is opened with HKDF-SHA256 (ikm: the OPAQUE session key, salt: the hex
  fingerprint, info: `fsf-device-key`) and AES-256-GCM.
- **The credential** (`{ deviceId, key, fingerprint, url }`) lives per saved server. "Remember
  this device" (on by default) encrypts it with `safeStorage` into `userData/credentials.json`
  (0600). Off, or when there is no real keyring, it stays in memory for this run, and the step
  says "This computer has no keyring, so you'll be asked again next time." A key is never
  written in the clear and never logged.
- **The key reaches the page as a cookie.** In that server's partition the main process pins the
  certificate with `setCertificateVerifyProc` (accept only the pinned SHA-256 for that host; any
  other host keeps Chromium's check) and sets `fsf_device=<id>.<key>` (HttpOnly, Secure,
  SameSite=Strict, a session cookie). `app.on("certificate-error")` always denies.
  **Finding:** the cookie alone is enough. `fetch`, `EventSource` (SSE) and `wss://`
  from the loaded FSF page all carry it and are accepted; with the cookie removed they are all
  refused (403, and the WebSocket never opens). No `onBeforeSendHeaders` header was needed.
- **Every open re-checks.** Opening a paired server reads its certificate again. A different
  certificate shows "This isn't the server you paired with. Its certificate changed." on the rail
  and in the server area, loads nothing, and sends no key. It is never accepted automatically:
  **Forget and pair again** (confirmed) or **Cancel**. Opening also asks the server
  (`GET /api/devices` with the key) whether this device still exists; if it was removed, the key
  is dropped and the step asks for the password again. The same check runs when the page's API
  calls are refused with 401/403.
- **Forget this device** (rail menu, title-bar menu, Recent …) asks first, then asks the server
  to `DELETE /api/devices/<id>` (only if it still presents the pinned certificate), deletes the
  key and the pin, and clears the partition. The message says whether the server could remove it.
- **Rate limits and errors** come from the server: "Wrong password." (the field stays and is
  focused), "Too many tries. Try again in N minutes.", "Pairing is off on that computer. Run
  `fsf password` on it first." and an honest "Couldn't reach ..." when nothing answers. A server
  that was paired before and now has pairing off says the same instead of falling back to a token.

## Dictation (speech)

FSF's composer dictation uses the Web Speech API. **Measured on Electron 45.6 on Linux:**
`SpeechRecognition` exists, `getUserMedia` works with the microphone allowed, and then recognition
fails at once with `error: network`. Chrome sends the audio to Google's speech service; Electron
doesn't ship that service or its API keys. So FSF Desktop brings its own recognizer instead of
relying on it. (Real capture was checked on Linux with PipeWire: `getUserMedia` returns the
real devices through Chromium's PulseAudio client, which doesn't involve the display server, so
Wayland vs X11 makes no difference. Linux and Windows need no extra entitlement or portal.)

- **Engine: on-device, offline.** sherpa-onnx (`sherpa-onnx-node` 2.0.3, Apache-2.0, actively
  maintained by the k2-fsa / next-gen Kaldi team) runs in an Electron `utilityProcess`
  (`main/speech/worker.ts`) with no network and no window. It is a **streaming** recognizer, so
  FSF gets real interim results and silence endpointing, which Whisper-style models can't give
  without chunk hacks. The native library ships per platform (`sherpa-onnx-linux-x64`, `-win-x64`,
  `-darwin-arm64`, `-darwin-x64`) and is unpacked from the asar (`asarUnpack`).
- **Model: downloaded only after you agree.** `streaming-zipformer-en-2023-06-26` (int8), English
  only, Apache-2.0 (trained on LibriSpeech, CC BY 4.0), **72.7 MB** in four files, from a pinned
  Hugging Face commit with each file's size and SHA-256 in `main/speech/manifest.ts`. It goes to
  `<userData>/speech/<id>/` (never `~/.cache`). Files arrive in a `.partial` folder, are checked as
  they stream in and moved into place only if all four match; a mismatch is thrown away and
  reported. It writes capitals without punctuation; `text.ts` lower-cases it, capitalises the first
  letter and "I". Other languages get a clear error ("understands en only"), not silence.
- **In FSF.** The first time you press the microphone, FSF's composer shows a prompt (it is FSF's
  own `DictationSpeechPrompt`, in FSF's tokens): what it is, the size and licence, **Download 73
  MB** / **Not now**, then a progress bar with **Cancel**, **Try again** on failure, and **Start
  dictation** when ready. Errors are plain: "Speech model not downloaded.", the engine's own load
  error, "Microphone access is blocked. Allow FSF Desktop to use the microphone in your system's
  privacy settings", "No microphone found."
- **FSF's code.** `src/lib/fsf/dictation/desktopRecognition.mjs` is a `SpeechRecognition`-shaped
  class over `window.fsfDesktop.speech` (start/stop/abort, `lang`, `continuous`, `interimResults`,
  `onstart`/`onaudiostart`/`onresult`/`onerror`/`onend`). `useDictation` prefers it when the bridge
  exists and otherwise uses Web Speech exactly as before, so a browser sees no change. The page
  captures the microphone itself (the track FSF already opened), resamples to 16 kHz in an
  AudioWorklet and sends 100 ms chunks.

### Security: the one preload on server views

Before this, server views had **no preload**. Now they have exactly one, `preload/speech.ts`,
confined to speech:

- It exposes **one frozen object**, `window.fsfDesktop.speech`, with nine calls (`status`,
  `onStatus`, `download`, `cancelDownload`, `begin`, `push`, `end`, `abort`, `onEvent`). No Node,
  no `ipcRenderer`, no generic channel. The shell's own preload and API are not in server views.
- Every argument is checked in the preload (`shared/speech-bridge.ts`) and again in the main
  process: language tag, session id, and audio only as a `Float32Array` of at most one second.
- The main process answers only the **main frame** of a registered server view, while that frame
  is still on the origin the server was added with (`main/speech/ipc.ts`). The shell, other
  windows and iframes are not registered. A page that navigates away loses its session.
- **Download needs a real click.** `download()` is refused unless the page has transient user
  activation (`navigator.userActivation.isActive`), which a script can't fake. Residual risk: a
  malicious server could get that activation from a stray click and make this computer fetch the
  pinned 73 MB file. It can't change what is fetched or where it goes.
- Audio is only what the page itself captured (FSF's own `getUserMedia` track); the main process
  never opens the microphone. The recognizer process has no network and a minimal environment.
  One session at a time, at most 30 minutes of audio each (then it ends like a browser's does and
  FSF starts the next).
- **Microphone permission** (`main/permissions.ts`, tested): `media` is allowed only when every
  requested type is `audio`, from the main frame, on that session's own server origin. Camera,
  screen capture, other origins and subframes are refused; the shell and default session never get
  it. macOS asks once through `systemPreferences.askForMediaAccess('microphone')`; the app has
  `NSMicrophoneUsageDescription` and the `com.apple.security.device.audio-input` entitlement
  (`build/entitlements.mac.plist`), both inert while builds are unsigned.

Packaging notes: the Linux build (AppImage/unpacked) was run with the real model. **Not tried
here:** the Windows and macOS builds. A macOS universal build needs both `sherpa-onnx-darwin-arm64`
and `sherpa-onnx-darwin-x64` installed (npm installs only the one matching the host), for example
`npm install --no-save --force --os=darwin --cpu=x64 sherpa-onnx-darwin-x64@2.0.3` on an arm64 Mac.

Tests: `test/speech-*.test.ts` (download state machine with an injected fetch, broker, recognition
loop, utility engine with a fake process, IPC sender checks, bridge validation, permission rules)
and FSF's `desktopRecognition.test.mjs` (the shim's event semantics). `e2e/speech.spec.ts` runs the
real shim against a fixture page with Chromium's fake microphone playing
`e2e/fixtures/speech-sample.wav`, a fake recognizer (`FSF_DESKTOP_SPEECH_ENGINE=fake`) and a tiny
fake model served locally (`FSF_DESKTOP_SPEECH_MANIFEST`); both switches work only with
`FSF_DESKTOP_E2E=1`. One test is skipped unless you point it at the real model:
`FSF_DESKTOP_REAL_SPEECH_MODEL=<folder> npm run e2e -- speech`.

## What it doesn't do yet

- Pairing is built (above), but the title bar has no "Devices" view of its own: manage devices in
  FSF's Settings → Devices on the server.
- The attention badge counts pending approvals only. A session that finished or asked a free
  question without an approval isn't in `/api/bootstrap`'s session summary, so it isn't counted.
- Dictation understands English only (the one speech model it can download), writes no
  punctuation, and needs a secure link to the server (http on this computer, or https such as a
  Tailscale link): the page's microphone capture is blocked by Chromium on plain http to another
  machine. FSF says so itself when that's the case.
- The dev binary is stock Electron: fuses and auto-update only apply to packaged builds.

## Linux keyring

Hyprland and other window managers aren't on Chromium's list of desktops with a keyring, so
Electron would fall back to a plaintext store (`basic_text`). FSF Desktop passes
`--password-store=gnome-libsecret` before startup, which needs a Secret Service on D-Bus
(gnome-keyring, KeePassXC, or kwallet's bridge). If `safeStorage` still reports `basic_text`,
the connect screen shows the quiet line "This computer has no keyring, so you'll be asked again
next time." Device keys are then kept in memory only: remembering a device needs a real keyring,
and nothing is ever written to disk in the clear.

