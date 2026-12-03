# 0006: Paired devices: one ADE password, device keys, TLS on the same port

**Status:** accepted, 2026-12-02. This ADR replaces two parts of ADR 0004:

- Host tools are no longer loopback-only for paired devices.
- `--remote` also serves TLS on the same port.

The rest of ADR 0004, including the sign-in link for browsers and phones, is unchanged.

## Context

ADE Desktop (`desktop/`, plan: `docs/superpowers/plans/2026-12-02-ade-desktop.md`) connects to ADE
servers on this computer, on the local network and on Tailscale, and shows each server's own UI.
The user wants to do real work on a remote server from it, including the terminal and the file
editor, and to unlock a server with one password they can remember.

Today, a remote device proves one shared token (ADR 0004). On home Wi-Fi the token travels over plain
HTTP, and anyone who sees the link or the traffic can use ADE. That is why the terminal, the editor,
skills, connectors, agent installs and browser-cookie import are refused for every request that
does not come from loopback (`ade-local.mjs`, "Host tools are available only on this machine").

Typing a password over that same plain HTTP would be no better than the token. A password that is
sent, or a hash that a passive listener can try offline, would be worse, because people reuse
passwords.

Sources and versions: `research_notes/Desktop shell engine/pairing-and-transport.md`.

## Decisions

### One ADE password per server, set on that server

- **Setting it:** `ade password` sets or changes it, with a no-echo prompt. The first
  `ade --remote` run in a terminal offers to set one. Registration is accepted only from loopback.
- **What's stored:** ADE keeps an OPAQUE registration record in `~/.ade/pairing.json` (mode 0600),
  never the password or a hash of it. OPAQUE is RFC 9807 (Informational, 2025), implemented by
  `@serenity-kit/opaque`, which is WASM with no native dependencies. It's pinned to an exact
  version.
- **No password, no pairing:** without a password set, pairing is off and ADE behaves as it does
  today.

### TLS on the port ADE already uses

- **Certificate:** under `--remote`, ADE creates a self-signed EC P-256 certificate on first start
  (`@peculiar/x509`). It's stored in `~/.ade/tls/` (0600) and reused, so its fingerprint stays
  stable.
- **One port, both protocols:** the listener peeks at the first byte of each connection. TLS
  handshakes (0x16) go to an HTTPS server, and everything else to the existing HTTP server. Both
  serve the same handler and the same upgrade handlers (WebSocket, SSE), so browsers and phones
  keep working over plain HTTP exactly as before. There is still one port and one listener, so
  the "one ADE bind" invariant holds.

### Pairing binds the password to the certificate

- **Login:** OPAQUE runs over TLS only. `@serenity-kit/opaque` 1.1.0 has no `context` option, so
  the certificate is bound through the OPAQUE identities instead:
  `{ client: "ade", server: <hex SHA-256 of the certificate's DER encoding> }`. The identities are
  fixed when `ade password` registers. On login, the app uses the fingerprint of the certificate
  it actually received on the TLS socket, never the one `/api/hello` reports.
- **Why a man-in-the-middle fails:** an attacker presenting its own certificate gives the app a
  different server identity, so `client.finishLogin` fails and the server never receives a
  finish. Nothing in the exchange lets a listener guess the password offline.
- **Certificate changes need a new password:** `pairing.json` records the fingerprint it was
  registered with. If the certificate changes, pairing turns off (`hello.pairing` is false) until
  `ade password` is run again.
- **Pinning:** after a successful login, the app pins the fingerprint for that server and refuses
  any other certificate (`setCertificateVerifyProc`).
- **Rate limit:** 5 login attempts per remote address without a success, then an exponential
  lockout (1, 2, 4 … 60 minutes), plus a global cap of 40 a minute. A login only finishes from
  the address that started it. Failures are logged without the address's input.

### Device keys

- **Issuing:** a successful login issues a random 32-byte device key, encrypted with the OPAQUE
  session key inside the TLS response.
- **Storing:** the server stores only the key's SHA-256, with a name, created and last-seen dates,
  in `~/.ade/devices.json` (0600). The app stores the key in the OS keychain with `safeStorage`.
  On Linux the app forces libsecret and never persists the key under `basic_text`.
- **Presenting:** the key travels as an `ade_device` cookie (HttpOnly, Secure, SameSite=Strict)
  set in that server's own Electron partition, or as a header on the app's own API calls. It is
  only accepted over TLS.
- **Managing:** devices can be listed and removed from loopback or from a paired device, and a
  Devices section in ADE's Settings lists them. A removed device is refused on its next request.
  Changing the password keeps existing devices; removing them is a separate action.

### What a paired device may do

The request guard gains one rule: a TLS request with a valid device key is accepted, and it also
passes the host-tools gate. That unlocks the terminal, editor, skills, connectors, agent installs
and cookie import. Everything else is unchanged:

- Loopback rules and the Origin fence stay as they are.
- The shared token and the sign-in link still admit browsers and phones to everything except host
  tools.
- `tailscale serve` proxying behaves as before.

### Discovery

- **`GET /api/hello`:** a public, unauthenticated route returning only `ade: true`, a display name,
  the version, and whether pairing and TLS are on. It returns no projects, sessions or paths.
- **mDNS:** under `--remote` only, ADE advertises `_ade._tcp` with `@homebridge/ciao`. A loopback-only
  ADE advertises nothing.

## Alternatives considered

- **Send the password over the existing HTTP sign-in.** Rejected: a listener on the Wi-Fi gets the
  password.
- **SRP-6a.** Rejected: the JavaScript implementations found were last released between 2018 and
  2022.
- **Trust the certificate on first use with no binding.** Rejected: the first connection could be
  intercepted without anyone noticing.
- **A separate HTTPS port.** Rejected: a second listener breaks the one-bind invariant and adds a
  firewall rule for users.
- **A pairing code shown on the server.** Rejected: the user asked for one password, and remote
  servers are often headless.
- **Keep host tools loopback-only.** Rejected: remote terminal and editor work is the reason for
  the desktop app.

## Consequences

- **Pairing is one-time.** A user sets one password per server and types it once per device. After
  that the device key does the work, and removing a device does not require changing the password.
- **The terminal and editor work remotely, but only for paired devices over TLS.** Anyone with only
  the shared token or link still cannot run commands directly on the host.
- **On-network traffic from ADE Desktop is encrypted.** Browser traffic on plain HTTP stays as
  exposed as ADR 0004 already says.
- **Browsers that reach the TLS port directly see a certificate warning.** They keep using plain
  HTTP or the Tailscale HTTPS link instead.
- **The certificate-to-context binding is ADE's own construction** on a library with one maintainer
  (pentested; the Rust crate under it was audited). Tests cover a man-in-the-middle proxy with its
  own certificate, replayed messages, wrong passwords, the rate limit and device removal, all
  before this ships.
- **ADE gains four runtime dependencies,** `@serenity-kit/opaque`, `@peculiar/x509` (with its
  `reflect-metadata` polyfill) and `@homebridge/ciao`, and its minimum Node becomes 22.12.
- **The secrets live in ADE's data directory.** Deleting `~/.ade/pairing.json` turns pairing off.
  Deleting `~/.ade/devices.json` signs every device out. Deleting `~/.ade/tls/` creates a new
  certificate, so you must run `ade password` again and every device must pair again.
