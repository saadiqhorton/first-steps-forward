# FSF Desktop

An Electron app that connects to any FSF and shows that server's own web UI. Servers sit on a left rail, and Home and **+** open the connect screen. It can start FSF on this computer, finds FSF servers on your network and on Tailscale, and updates itself and the servers it is connected to.

FSF Desktop does not include an FSF server. Run one on this computer (`npx @dezignerdrugz/first-steps-forward`) or pair with one on another computer.

## Install

Installers for Linux (AppImage and tarball) and Windows are on the [Releases](https://github.com/saadiqhorton/first-steps-forward/releases) page. They are **unsigned**: no publisher certificate and no notarization, so each operating system warns on the first launch.

**Linux, AppImage (any distro, supports updates)**

```sh
chmod +x FSF-Desktop-<version>-linux-x86_64.AppImage
./FSF-Desktop-<version>-linux-x86_64.AppImage
```

AppImages need FUSE 2 (`libfuse.so.2`). **Arch-based systems ship `fuse3` only**, and
there the AppImage stops with `dlopen(): error loading libfuse.so.2`. Either run it extracted,
which needs no FUSE:

```sh
./FSF-Desktop-<version>-linux-x86_64.AppImage --appimage-extract-and-run
```

or build the `PKGBUILD` below.

**Linux, Arch (AUR package `fsf-desktop-bin`)**

The repository has a `PKGBUILD` for the Linux tarball in [`packaging/aur/fsf-desktop-bin`](../packaging/aur/fsf-desktop-bin). It is not published on the AUR yet. Until it is, use the AppImage above, or build the package yourself with `makepkg -si` in that folder.

**Windows (NSIS installer)** Run `FSF-Desktop-Setup-<version>-win-x64.exe`. SmartScreen shows
"Windows protected your PC": choose **More info**, then **Run anyway**.

**macOS (DMG, universal)** No macOS installer is on the Releases page; build the DMG on a Mac (see [Desktop development](../docs/desktop.md#build-installers)). Then open the DMG and drag FSF Desktop to Applications. Because it's
unsigned, the first launch is refused: **right-click the app, choose Open, then Open** again. Or
remove the quarantine flag once:

```sh
xattr -dr com.apple.quarantine "/Applications/FSF Desktop.app"
```

To build an installer yourself, see [Desktop development](../docs/desktop.md).

## Use it

**Connect to FSF on this computer.** On the connect screen, choose **This computer**. If FSF is already running on port 3100 the app connects to it. Otherwise it offers to start `fsf` for you, or to run it with `npx` after you confirm. Quitting the app leaves FSF running.

**Connect to FSF on another computer.** On that computer run `fsf password`, then `fsf --remote`. In FSF Desktop, pick it under **On your network** or type its address. Compare the certificate shown with **Settings, Devices** on that computer, then enter the password. Remove a device in that FSF's **Settings, Devices**, and turn pairing off with `fsf password --off`. See [Remote access](../docs/remote-access.md).

**Update.** The info button in the title bar opens **About / Updates**. The app checks for its own updates when it starts and every 6 hours (switch this off there; **Check now** always works). Nothing downloads or installs without a click. The Linux AppImage and the Windows installer update themselves, a signed macOS app can, and an unsigned macOS app cannot. A pacman install updates with `yay -Syu`, and a development build says to `git pull`. The same panel lists each connected FSF server that has a newer version and can update it. [How updates work](../docs/internals/desktop.md#updates-in-detail).

**Environment.** `ADE_DESKTOP_LOCAL_PORT` changes the port used for "This computer" (default 3100). `ADE_DESKTOP_USER_DATA` changes where the app keeps its saved servers and settings.

**Linux keyring.** Remembering a paired device needs a Secret Service keyring (gnome-keyring, KeePassXC or kwallet's bridge). Without one, device keys stay in memory and you pair again on the next launch.

**Dictation.** The microphone button in FSF's composer works in the desktop app. The first press offers to download a 73 MB English speech model, which then runs on this computer with no network. It supports English only and adds no punctuation.

## More

- [Desktop development](../docs/desktop.md): set up, run, test, build and release.
- [Desktop internals](../docs/internals/desktop.md): discovery, pairing, dictation and the security model.
