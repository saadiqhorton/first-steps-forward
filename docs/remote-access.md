# Remote access and FSF Desktop

```sh
npx @dezignerdrugz/first-steps-forward --remote
```

FSF prints a sign-in link next to its usual address:

```text
FSF is running.
  This computer:  http://127.0.0.1:3100
  Your devices:   http://192.168.1.135:3100/?token=…  (same Wi-Fi)
                  https://<your-machine>.<tailnet>.ts.net/?token=…  (Tailscale)
The Tailscale line appears only when Tailscale is connected. Open a link once on each phone or laptop; it stays signed in. Ctrl+C stops FSF.
Wi-Fi links are plain HTTP: fine at home, not on public Wi-Fi.
```

Open the link on a phone or laptop connected to the same Wi-Fi. It signs that browser in and opens FSF; from then on the plain address (`http://192.168.1.135:3100`) works there too. There is no account, password or configuration:

- **The link stays the same.** FSF makes its access token once and keeps it in `~/.fsf/remote-token`. Delete that file to sign every device out; the next `fsf --remote` makes a new link.
- **Home networks only.** The Wi-Fi link is plain HTTP, so anyone on the same network could read it in transit. Use it at home, not on public or shared Wi-Fi.
- **Tailscale is optional.** If [Tailscale](https://tailscale.com) is already connected, FSF adds a second link that works from your Tailscale devices wherever they are: HTTPS through `tailscale serve` while FSF runs (when your tailnet has HTTPS certificates turned on), otherwise the plain tailnet address. Nothing is left in your Tailscale settings when FSF stops.
- **Some tools stay on this computer.** The built-in terminal, the file editor, skills, connectors and installing or updating agent CLIs work only on the computer running FSF, and on devices paired with an FSF password (below). The link alone never unlocks them.
- **FSF password and paired devices (for FSF Desktop).** Run `fsf password` on the computer running FSF to set one password (8+ characters, typed twice without echo; it needs a terminal). FSF Desktop proves it once over an encrypted connection, then holds its own device key, so the terminal and editor work from that device. FSF keeps only an OPAQUE registration record in `~/.fsf/pairing.json`, never the password. Under `--remote` (or a non-loopback `--host`) FSF's port also speaks TLS, with a self-signed certificate made once in `~/.fsf/tls/`; plain HTTP on the same port works as before, and browsers that open the TLS port directly see a certificate warning. Pairing is limited to 5 attempts per address, then waits of 1, 2, 4 ... minutes. Paired devices are listed in `~/.fsf/devices.json` (only a hash of each key) and in **Settings, Devices**, where one can be removed and is refused on its next request. `fsf password` again changes the password and keeps paired devices; `fsf password --off` turns pairing off; deleting `~/.fsf/devices.json` signs every device out; deleting `~/.fsf/tls/` makes a new certificate, so run `fsf password` again and re-pair.
- **Discovery:** FSF Desktop finds FSF started with `fsf --remote` on your network (it announces `_fsf._tcp` over mDNS and answers `GET /api/hello` with only its name, version, whether pairing and TLS are on, and the certificate fingerprint; no projects, sessions or paths). A loopback-only FSF announces nothing.
- **Another port:** `fsf --remote --port 3200`. Ctrl+C stops FSF, and the links stop working until you run `fsf --remote` again.

If the link does not open on the other device, check that both are on the same network (guest and office networks often keep devices apart), that this computer's firewall allows incoming connections on FSF's port, and that this computer's address has not changed since FSF started.

## FSF Desktop

FSF Desktop is an app that connects to any FSF and shows that FSF's own interface. Servers sit on a left rail, so one window can hold your laptop's FSF and a desktop at home. It finds FSF on your network by itself, and over Tailscale if you use it.

- **Install:** download the installer for your system from this repository's GitHub Releases (Linux AppImage, Windows installer, macOS DMG; builds are unsigned, so the first launch shows an OS warning). [`desktop/README.md`](../desktop/README.md) has the steps for each system. To build one yourself, run `npm run desktop:dist` in a checkout. On Omarchy and other Arch systems the AppImage needs `./FSF-Desktop-<version>-linux-x86_64.AppImage --appimage-extract-and-run` (they ship no FUSE 2); on Omarchy and Arch, `yay -S fsf-desktop-bin` installs it and Omarchy's Update keeps it current.
- **From source:** `npm run desktop` (installs what it needs on the first run, then opens the app).
- **Pair it with another computer, in 3 steps:**
  1. On that computer, run `fsf password` and choose a password.
  2. On that computer, run `fsf --remote`.
  3. In FSF Desktop, pick it from "On your network" (or type the address `fsf password` printed), check the certificate matches, and enter the password.

  Once paired, the terminal and editor work from the app. Manage and remove devices in **Settings, Devices** on that computer; `fsf password --off` turns pairing off.

- **Updates:** FSF Desktop updates itself from this repository's GitHub Releases (Info button, About / Updates: Check, Download, Restart to update; automatic checks at start and every 6 hours, switch off there). It can also update the FSF on a server it's connected to (**Update FSF on <server>**): a global npm install or project-local install gets the newer `@dezignerdrugz/first-steps-forward`; a git checkout is fast-forwarded (`git pull --ff-only`, `npm ci` if the lockfile changed, `npm run build`) only when its tree is clean, it has an upstream and no local commits, and is otherwise refused with the reason, never stashed, rebased or reset; FSF then restarts once no agent is working (a checkout started with `node scripts/start-local.mjs` can't restart itself, so it says to). With kept Customize changes, Customize re-applies them onto the new version first and asks you when it can't. It needs this computer or a paired device (the link alone gets 403). A desktop release is published on purpose, never by a script here: from `desktop/`, with `GH_TOKEN` set, `npm run build && node scripts/run.mjs --test-tmp electron-builder --linux --x64 --publish always`.

**Dictation.** The mic button in every chat box types what you say, using the browser's own speech recognition (Chrome, Edge or Safari; Firefox and browsers embedded in other apps don't have it). FSF loads no speech model and sends no audio to its own server; the browser's speech service does the listening. The arrow next to the mic picks which connected microphone to use (Chrome and Edge 135+; other browsers use their default mic) and remembers it per device. Dictation needs a secure page, so it works on this computer and through the HTTPS (Tailscale) link, not through the plain-HTTP Wi-Fi link. In FSF Desktop, dictation runs on this computer with its own offline English speech model (a one-time download of about 73 MB, only after you agree) instead; see `desktop/README.md`. Turn the start sound on or off with **Dictation chime** in Luna's settings.

Check this machine's setup with `npx @dezignerdrugz/first-steps-forward doctor`. The built-in terminal is optional; when its platform binary is unavailable, the rest of FSF still works. `fsf browser-setup` explains or installs host packages needed by Chrome on supported Linux systems.
