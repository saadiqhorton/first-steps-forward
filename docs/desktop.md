# Desktop development

FSF Desktop is an Electron app in [`desktop/`](../desktop). It is its own npm project, separate from the FSF server in the repository root, and it shows the web UI of whichever FSF server you connect it to. This page is for working on the desktop app. To install and use it, see [desktop/README.md](../desktop/README.md). For how it works inside, see [Desktop internals](internals/desktop.md).

## Prerequisites

- Node.js 22.12 or newer, with npm. `desktop/.npmrc` sets `engine-strict`, so `npm ci` fails on an older Node. CI uses Node 24.
- Git.
- A graphical session to run the app in development. On a headless Linux machine, run it under `xvfb-run -a`.
- The FSF root dependencies, if you also work on the server: see [Development](development.md).

Each installer is built on its own operating system: the Linux AppImage and tarball on Linux, the Windows installer on Windows (or Linux with Wine), the macOS DMG on macOS.

## First checkout

From the repository root:

```sh
npm run desktop
```

The first run installs `desktop/` dependencies with `npm ci`, then starts the app in development mode (`electron-vite dev`: renderer hot reload, main process restarts on change). Electron downloads its binary on first use, so the first start takes a moment. Downloads for Electron and electron-builder go to `desktop/.cache/` (gitignored), never to `~/.cache`.

To install by hand instead, run `cd desktop && npm ci`, then `npm run dev` from `desktop/`.

## Run it against a local FSF

FSF Desktop does not contain an FSF server. It connects to one. To work on both together, run the server from this checkout in one terminal and the desktop app in another.

```sh
# terminal 1, from the repository root
npm run build
PORT=3999 npm start

# terminal 2, from the repository root
FSF_DESKTOP_LOCAL_PORT=3999 FSF_DESKTOP_USER_DATA=../test-tmp/desk npm run desktop
```

`PORT=3999` keeps the server off 3100, which the installed `fsf` uses. To keep FSF's data out of your real `~/.fsf/`, start the server with `HOME` set to a scratch folder.

| Variable                 | Default                                             | What it does                                                                                                      |
| ------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `FSF_DESKTOP_LOCAL_PORT` | `3100`                                              | Port of "This computer's" FSF: the port it probes and starts, and the port a bare typed address gets.             |
| `FSF_DESKTOP_USER_DATA`  | The `FSF Desktop` folder in your app-data directory | Where `servers.json`, `settings.json` and `logs/local-fsf.log` live. A relative path is resolved from `desktop/`. |
| `FSF_DESKTOP_MAX_LIVE`   | `4`                                                 | How many server views stay loaded at once (1 to 32).                                                              |

Switches that start with `FSF_DESKTOP_` and are not in this table exist only for tests and work only with `FSF_DESKTOP_E2E=1`.

### How the app finds or starts a server

The code is `desktop/main/local-fsf.ts` and `desktop/main/discovery.ts`.

1. **This computer.** The app probes `http://127.0.0.1:<port>`. If an FSF answers (`GET /api/hello`, with a page-title fallback for older versions), it connects and starts nothing.
2. **Start FSF.** If nothing answers, the connect screen offers to start one. The app looks for `fsf` on `PATH` and runs `fsf --port <port>` as an argument array, never through a shell. It gives FSF 60 seconds to answer.
3. **No `fsf` installed.** It offers `npx -y @dezignerdrugz/first-steps-forward@latest --port <port>`, only after you confirm, and waits up to 180 seconds.
4. **Quitting** leaves a server it started running, because an agent may be mid-turn. Its output goes to `<userData>/logs/local-fsf.log`. Stop ends a process this app instance started, or asks another FSF to stop with `POST /api/shutdown`.
5. **Other computers.** The app also lists FSF servers it finds on your network (mDNS `_fsf._tcp`) and on Tailscale, and you can type any address. Each candidate is confirmed with `GET /api/hello` before it is shown.

## Checks

```sh
npm run desktop:check                 # from the root: lint, type check and unit tests
npm --prefix desktop run e2e          # build, then every Playwright test against Electron
npm --prefix desktop run e2e -- discovery.spec.ts   # one spec
```

`desktop:check` runs `desktop/`'s `check` script (eslint, `tsc` for main, renderer and e2e, then `node --test "test/**/*.test.ts"`). CI runs it on every pull request. The Playwright tests are not part of CI. They launch the built app headless (`--ozone-platform=headless`), with `HOME`, the XDG folders, `TMPDIR` and userData under the repository's `test-tmp/`, and an ephemeral FSF port. They never use 3100. The pairing tests run a real FSF from this checkout, so run `npm run build` in the root first. `e2e/packaged.spec.ts` boots the unpacked Linux build and is skipped until you have run `npm run dist:linux`.

`npm run token-audit` in the root also checks the desktop renderer's CSS and TSX. How the tests are built is described in [Desktop internals](internals/desktop.md#tests).

## Build installers

From the repository root, `npm run desktop:dist` builds for the system you are on (`dist:linux`, `dist:win` or `dist:mac`). To pick one, run it from `desktop/`:

| Script               | Output in `desktop/release/`                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| `npm run dist:linux` | `FSF-Desktop-<version>-linux-x86_64.AppImage`, `FSF-Desktop-<version>-linux-x64.tar.gz`, `latest-linux.yml` |
| `npm run dist:win`   | `FSF-Desktop-Setup-<version>-win-x64.exe` (NSIS), `latest.yml`                                              |
| `npm run dist:mac`   | `FSF-Desktop-<version>-mac-universal.dmg` and `.zip`, `latest-mac.yml`                                      |

All three run `electron-builder` with `--publish never`, so building never uploads anything. The packaging settings are in `desktop/electron-builder.yml`. There is deliberately no `pacman` target. Electron fuses are set on every packaged binary; check one with `npx @electron/fuses read --app release/linux-unpacked/fsf-desktop`.

A universal macOS build needs both `sherpa-onnx-darwin-arm64` and `sherpa-onnx-darwin-x64`. npm installs only the one for your CPU, so on an Apple Silicon Mac add the other with `npm install --no-save --force --os=darwin --cpu=x64 sherpa-onnx-darwin-x64@2.0.3`.

## Signing and notarization

There is none. The configuration sets `mac.identity: null`, sets no `win.publisherName`, and CI holds no signing keys, so every installer is unsigned and each operating system warns on first launch. `desktop/build/entitlements.mac.plist` and the microphone usage text are present for a future signed build and do nothing today. Do not set `win.publisherName` without real Authenticode signing: the updater would then refuse every update.

## Releases

FSF and FSF Desktop share a version number. [Releasing](RELEASING.md) has the full procedure; the desktop part is:

1. Set the same version in `desktop/package.json` and `desktop/package-lock.json` as in the root, in a pull request, and merge it once CI is green.
2. Push the tag: `git tag v<version> && git push origin v<version>`.
3. The **Release** workflow (`.github/workflows/release.yml`) publishes the npm package, builds the Linux and Windows installers on GitHub's machines, and waits for the npm publish before releasing. It fails if the tag does not match `desktop/package.json`. It creates the GitHub Release if needed and attaches every installer and `latest*.yml`. Installed apps offer the update from **About / Updates**. The workflow does not build macOS.
4. If the build itself needed a fix after the tag was pushed, run the workflow from the Actions tab with the same tag. It rebuilds from the branch you run it on and replaces the files.

The updater reads a published, non-draft, non-prerelease release. Its source is `publish` in `desktop/electron-builder.yml`.

## Common problems

**`npm ci` fails with an engine error.** Your Node is older than 22.12.

**The first start hangs on "Downloading Electron binary".** Electron's binary downloads to `desktop/.cache/electron` on first use. Re-run once the network is back.

**Port 3100 is already in use.** Another FSF is running. Connect to it, or set `FSF_DESKTOP_LOCAL_PORT` to another port.

**No window on a headless Linux machine.** Run `xvfb-run -a npm run desktop`. The Playwright tests need no display.

**The AppImage stops with `libfuse.so.2`.** AppImages need FUSE 2, and Arch ships only `fuse3`. Run it with `--appimage-extract-and-run`.

**Linux keyring.** Remembering a paired device needs a Secret Service (gnome-keyring, KeePassXC or kwallet's bridge). Without one, keys stay in memory and you pair again on the next launch.

**The terminal says "node-pty could not be loaded".** This is the FSF server, not the desktop app. `node-pty` has no Linux prebuilt binary and compiles C++ on install, which fails without a toolchain (g++, make, python3). It is optional, so FSF still runs, minus the built-in terminal. CI and the release steps install a prebuilt copy instead:

```sh
npm install --no-save --no-package-lock node-pty@npm:@lydell/node-pty@1.2.0-beta.18
```

**A Windows or macOS installer will not build on Linux.** The DMG needs macOS. NSIS from Linux needs Wine. Build each installer on its own system.
