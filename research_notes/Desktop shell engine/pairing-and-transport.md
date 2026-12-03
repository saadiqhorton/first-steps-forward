# ADE Desktop: pairing and transport research (2026-12-02)

Legend: [S] = read from a primary source this session; [I] = my inference; [?] = not verified, test before relying.
npm data is from `npm view` run 2026-12-02.

## 1. PAKE in Node/JS

### Standards status
- OPAQUE: RFC 9807, July 2025, Informational (IRTF CFRG). Needs an OPRF (RFC 9497, Dec 2023, Informational) and a KSF (Argon2id recommended). Has a `context` string in the transcript and an `export_key`. [S] https://www.rfc-editor.org/rfc/rfc9807 , https://www.rfc-editor.org/rfc/rfc9497
- SPAKE2: RFC 9382, Sept 2023, Informational. Transcript includes both identities; key confirmation by MAC over TT; has an AAD input. [S] https://www.rfc-editor.org/rfc/rfc9382
- CPace: draft-irtf-cfrg-cpace-21 (Apr 2026), in RFC Editor queue ("First Edit"), no RFC number yet. [S] https://datatracker.ietf.org/doc/draft-irtf-cfrg-cpace/
- SRP-6a: RFC 5054 (TLS-SRP) / RFC 2945; no CFRG-era standard. Not a strong-aPAKE in the OPAQUE sense but does store a verifier (server compromise needs a dictionary attack, same class as OPAQUE with a KSF).

### Candidates
| Option | Version / last release | Native deps | Audit | Notes |
|---|---|---|---|---|
| `@serenity-kit/opaque` | 1.1.0, 2026-02-01 (1.0.0 2025-11-01) | None; Rust `opaque-ke` compiled to WASM (README says "based on opaque-ke"; WASM is [I] from the `webassembly` tag, unconfirmed on the page); ~890 KB unpacked | 7ASecurity pentest + whitebox review (OTF Red Team Lab); underlying `opaque-ke` was audited by NCC Group, June 2021 (v0.5.0, fixes in 1.2.0) [S] | Cites RFC 9807. Maintainer is a single npm account (nikgraf). Engines not stated; WASM runs in Node 22 [I]. |
| `@cloudflare/opaque-ts` | 0.7.5, published 2022-02-15 (npm "modified" 2026-09 is metadata only) | None (pure TS) | None stated | Implements IETF draft v07 (old, pre-RFC, not wire-compatible with RFC 9807) and depends on `@noble/hashes` 0.4.4, `voprf-ts` 0.8.0 (both ancient). 4 open issues incl. "Unable to login due to handshake error" (#24, Sep 2025). Do NOT use. [S] https://github.com/cloudflare/opaque-ts |
| `opaque-ke` (Rust) | not JS | n/a | NCC 2021 | https://github.com/facebook/opaque-ke . Only relevant if we ever ship a Rust sidecar; no. |
| `secure-remote-password` | 0.3.1, 2018 | none (uses `jsbn`, `crypto-digest-sync`) | none | Abandoned, 1024-2048 bit BigInt via jsbn, SHA-1 default in old versions [I]. |
| `tssrp6a` | 3.0.0, 2021-06 | none | none | Typed, uses native BigInt; stale 5 years. |
| `spake2` (npm) | 1.0.2, 2022-05 | none (uses `elliptic`, `bn.js`) | none | Stale, old curve libs. |
| `cpace` (npm) | 1.2.4, 2023 | n/a | n/a | Unrelated package (CLI tool deps chalk/chokidar). Not a CPace implementation. |
| Roll your own SPAKE2/CPace on `@noble/curves` 2.4.0 (2026-08-27, ristretto255 + hashes) | ours | none | none (ours) | ~100 lines; RFC test vectors available. Audit burden is ours. |

### Recommendation
Use `@serenity-kit/opaque` (OPAQUE, RFC 9807, argon2id key stretching option). It is the only maintained, no-native-deps JS option with an external security review and a current-RFC wire format. Pin the exact version, vendor/lock the WASM, and add a known-answer test. Fallback if the WASM dependency is rejected: CPace/SPAKE2 hand-built on `@noble/curves`, with the password stored only as a verifier-less secret (weaker server-compromise story) [I].
Honesty note: OPAQUE is overkill if the password is only checked on pairing, but it is the right one if the server stores only a registration record: a stolen `~/.ade` file then does not hand out the password.

API shape (from README) [S]: `server.createSetup()` once per server; registration: client `startRegistration` -> server `createRegistrationResponse` -> client `finishRegistration`, server stores the registration record; login: client `startLogin` -> server `startLogin` -> client `finishLogin` -> server `finishLogin`, both get `sessionKey`; options `identifiers`, `keyStretching`, `exportKey`.

### Binding the TLS cert into the PAKE
Problem: MITM terminates TLS with its own cert, then relays or runs its own PAKE. Goal: the pairing succeeds only if the cert the client sees is the one the real server holds.
Options, strongest first [I, built on RFC text above and Node docs]:
1. Context binding: pass `context`/`identifiers` = `"ade-pair-v1" || SHA-256(server cert DER)`. RFC 9807 puts `context` in the transcript preamble. The client computes the fingerprint from the cert it actually received on the TLS connection (`tls.connect({rejectUnauthorized:false})`, `socket.getPeerCertificate().fingerprint256`); the server uses its own cert (`tlsSocket.getCertificate().fingerprint256`). A MITM with a different cert makes the two transcripts differ so `finishLogin` fails (the MITM cannot compute the client's MAC without the password-derived key). Node docs: https://nodejs.org/docs/latest-v22.x/api/tls.html
2. TLS exporter channel binding: after the PAKE, both sides compute `HMAC(sessionKey, tlsSocket.exportKeyingMaterial(32, "EXPORTER-ade-pair", ctx))`, exchange and verify. Node supports `exportKeyingMaterial` (added v13.10.0). This binds to the TLS session, not just the cert, so it also defeats a relay that presents the real cert via a separate session only if the MITM cannot hold the real private key (true). Use 1 as well as 2.
3. Never accept "pairing worked" without a final mutual confirmation message that includes the fingerprint; only then persist the pin.
Also: the pairing endpoint must be attempt-limited per source and globally (OPAQUE stops offline brute force from a sniffer but an online MITM/guesser still gets one guess per attempt), and the "pair" window should be explicitly opened by the owner or rate-limited with backoff.

## 2. TLS and HTTP on one port (Node 22)

### Pattern
`net.createServer` with `pauseOnConnect: true`; on `connection`, `socket.once('data')` is unreliable for a peek, so use `socket.read(1)` after `'readable'`, then `socket.unshift(chunk)` and hand off: `(byte === 0x16 ? httpsServer : httpServer).emit('connection', socket)`. Node documents that `'connection'` can be emitted explicitly to inject connections into an `http.Server` and the socket can be any Duplex. [S] https://nodejs.org/docs/latest-v22.x/api/http.html . For `https.Server`/`tls.Server` the same trick is the established pattern [I; widely used, e.g. httpolyglot].
Details that bite:
- TLS ClientHello starts with 0x16 (handshake record). Plain HTTP methods start with ASCII letters; first byte 0x16 is unambiguous. PROXY protocol or HTTP/2 prior-knowledge (`PRI *`) are not used here.
- Slowloris on the peek: set a short timer (e.g. 5 s) for the first byte, then destroy.
- Do not leave a `'data'` listener attached; use `unshift` so the target server sees the byte.
- `remoteAddress` must be read from the original socket; `localRequest` checks must still work, since TLS sockets wrap the same TCP socket (`tlsSocket._parent` / `socket.remoteAddress` on the TLS socket is proxied) [I, test].
- WebSocket upgrade: after TLS termination, `'upgrade'` is emitted on the https server; you must attach the upgrade handler to BOTH servers. Node: unhandled upgrade with an accepted request destroys the socket. [S] Node http docs. The socket on upgrade is the TLSSocket, which works with `ws` (`handleUpgrade`) [I].
- SSE: a long-lived response works the same on TLS. The risk is the idle timeout: `server.keepAliveTimeout` (5 s default), `requestTimeout` (300 s default) and `headersTimeout`. These apply to the http.Server instances; confirm they do not kill streaming responses (requestTimeout only covers receiving the request) and send SSE heartbeats [S for defaults].
- Cert reload/rotation: `server.setSecureContext()` on the https server.
- Plain HTTP on 3100 stays for browsers. For paired devices, optionally force TLS-only for host-tool routes (terminal/editor): reject if `!req.socket.encrypted`.

### Library
`httpolyglot` 0.1.2, last release 2016-11-26, MIT, mscdex; README: "TLS and HTTP connections are easy to distinguish based on the first byte". 2 open issues, 3 PRs. Effectively unmaintained; ~60 lines. Recommendation: write it in-repo (`src/local/`) rather than depend on it. [S] https://github.com/mscdex/httpolyglot , `npm view httpolyglot`.

### Self-signed cert in pure Node 22
- No openssl CLI needed. Candidates:
  - `selfsigned` 5.5.0 (2026-01-12), 89 KB, deps `@peculiar/x509` ^1.14.2 + `pkijs`; engines node>=18. One call: `await selfsigned.generate(attrs, {...})`. Simplest API. [S npm]
  - `@peculiar/x509` 3.1.0 (2026-10-27), 183 KB unpacked, ASN.1 deps `@peculiar/asn1-*`, `tsyringe`; engines `^20.19.0 || >=22.12.0` (Node 22.12+ required). Uses WebCrypto; fine in Node 22. Note the 3.x major just released (Oct 2026); `selfsigned` still pins 1.14. [S npm]
  - `node-forge` 1.4.4 (2026-11-23), 1.7 MB unpacked, pure JS RSA keygen (slow, seconds); has had several signature/ASN.1 CVEs in 2025-26 [?: check advisories before choosing]. Not recommended.
  - Hand-rolled: `crypto.generateKeyPairSync('ec', {namedCurve:'prime256v1'})` + a ~80-line DER builder (TBSCertificate with SAN, BasicConstraints CA:false, EKU serverAuth, validity, ECDSA-SHA256 signature via `crypto.sign`). Zero deps; Node's `X509Certificate` can parse the result to verify. [I]
- Recommendation: `@peculiar/x509` (or the hand-rolled builder) with ECDSA P-256, 10-year validity is not accepted by Chromium for publicly trusted certs, but pinned self-signed certs are not subject to the 398-day rule [I; test in Electron]. Include SAN for hostname, `localhost`, and IPs; since the app pins by fingerprint, SAN mismatches are handled in the verify proc, not by the cert.
- Regenerate when the host name or IP set changes? No: pin fingerprint, not name; keep the cert stable so pins survive.

## 3. Electron cert pinning, isolation, header injection (Electron 45.6.0 current, 2026-12-02)

- Per-server isolation: `session.fromPartition('persist:ade-<serverId>')`; returns the existing session if it exists; `persist:` prefix means disk-backed. Options (e.g. cache) only apply if the partition was never used. [S] https://www.electronjs.org/docs/latest/api/session
- Pinning: `ses.setCertificateVerifyProc((request, callback) => ...)`; `request` has `hostname`, `certificate`, `validatedCertificate`, `isIssuedByKnownRoot`, `verificationResult`, `errorCode`; `callback(0)` accept (also disables Certificate Transparency), `callback(-2)` reject, `callback(-3)` use Chromium result; "The result of this procedure is cached by the network service." Compare `request.certificate` fingerprint (compute SHA-256 of the DER from `certificate.data` PEM) to the pin for that server; reject on any other. [S] same page. Set it per partition session so each server has its own pin.
- `app.on('certificate-error')` fires when verification fails; needs `event.preventDefault(); callback(true)`. It is the app-wide fallback; with a verify proc accepting the pin, it will not fire for that session. Keep a handler that always denies (`callback(false)`) to prevent accidental trust. [S] https://www.electronjs.org/docs/latest/api/app
- WebSocket and fetch from the loaded page: both go through the Chromium network service of that session, so the verify proc applies to wss:// and fetch alike [I, standard Chromium behaviour; [?] confirm with a wss:// test].
- Main-process `net.fetch`/`net.request` can be pointed to the same session (`session` option) to reuse the pin; Node `fetch`/`https` in main do NOT use it and need their own `checkServerIdentity`/pinned `ca`.
- Header injection:
  - `ses.webRequest.onBeforeSendHeaders({urls:[...]}, (details, cb) => cb({requestHeaders:{...details.requestHeaders,'x-ade-device': key}}))`. Docs: only the last listener is used; omitted filter matches all; modified headers sent when provided. Docs list `resourceType` `webSocket`, so handshake requests are in scope. Docs do NOT state whether `ws://`/`wss://` URL patterns match or that the upgrade handshake headers get replaced. [S, https://www.electronjs.org/docs/latest/api/web-request] Reserved-header modification fixes landed Dec 2025 (backports to 39/40) [S] https://releases.electronjs.org/pr/49241 . => Test upgrade requests explicitly [?].
  - Always scope the `urls` filter to the pinned origin so the device key is never sent to other hosts (e.g. embedded browser tabs).
  - Cookie: `ses.cookies.set({url, name, value, httpOnly:true, secure:true, sameSite:'strict'})` is sent automatically on fetch AND on WebSocket upgrades by Chromium's cookie jar (same-origin), no per-request code. Downside: any page script in that origin that can make requests sends it (same as header); httpOnly keeps JS from reading it. [I, standard browser behaviour]
  - Recommendation: cookie for the SPA session (simple, WS-safe), with the device key never exposed to renderer JS; header injection only as a belt-and-braces option. Use a per-partition scope. For the main-process HTTP calls, use the header. Server accepts either.
  - Better still [I]: don't send the raw long-lived key; send a short-lived signed token derived from it.

## 4. mDNS

| Lib | Version / date | Role | Notes |
|---|---|---|---|
| `@homebridge/ciao` | 1.4.1, 2026-11-27; engines node ^22.12 / ^24 / ^26 | responder only | RFC 6762/6763, passes Apple Bonjour Conformance Test, goodbye packets, `restrictedAddresses`. README: no browsing support yet ("eventually"). Does not hold the 5353 unicast socket; README cites RFC 6762 section 15 coexistence caveats with avahi/mDNSResponder (minor). Better with `ip` (iproute2) on Linux. MIT. [S] https://github.com/homebridge/ciao |
| `bonjour-service` | 1.4.4, 2026-07-28 | publish + browse | TS rewrite of `bonjour`; `publish()`, `find()`, `findOne()`; depends on `multicast-dns` ^7.2.5. 22 open issues, 9 PRs. [S] https://github.com/onlxltd/bonjour-service |
| `multicast-dns` | 7.2.5, 2022-05-16 | raw | Low-level; stale since 2022; open issues about Windows ("No responses on Windows" #41, 2017) and interface binding. [S] https://github.com/mafintosh/multicast-dns/issues |

Platform notes:
- Linux: avahi owns 5353 with SO_REUSEADDR; responders that also bind with reuse coexist, which is why ciao tolerates avahi. If `avahi-daemon` is running, publishing through ciao works but gives duplicates risk if names collide [I]. Firewall: UDP 5353 inbound must be allowed (ufw/firewalld).
- Windows: Defender Firewall prompts per app on first multicast bind; private-profile networks only unless user allows; Windows 10+ has native mDNS in the OS (dnsapi) that can hold 5353 [I; ?]. Prefer fallback manual entry/Tailscale.
- macOS: mDNSResponder owns 5353. Local Network privacy (macOS 11+) prompts for Bonjour/multicast; apps need `NSLocalNetworkUsageDescription` and `NSBonjourServices` (`_ade._tcp`) in Info.plist. [?] I could not read Apple TN3179 content; verify https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy . Unsigned/dev Electron builds attribute permission to the app or helper [?]; test on a clean user.
- Recommendation: server advertises `_ade._tcp` with `@homebridge/ciao` (maintained, conformance-tested, Node 22 declared). Electron main browses with `bonjour-service` (`find({type:'ade'})`), accepting the stale `multicast-dns` dep, or `multicast-dns` direct PTR query (small) if bonjour-service gives trouble. Treat mDNS as a hint only; the pinned fingerprint decides trust. Put the cert fingerprint prefix and server id in TXT; do NOT put secrets.

## 5. Tailscale peer discovery

- `tailscale status --json` is machine-readable; docs warn the format may change. [S] https://tailscale.com/kb/1080/cli
- Struct (ipn/ipnstate): `Status` has `BackendState`, `TailscaleIPs`, `Self`, `Peer` (map keyed by node key), `MagicDNSSuffix`; `PeerStatus` has `HostName`, `DNSName`, `TailscaleIPs`, `OS`, `Online`, `Active`, `ExitNode`, and `Tags` (omitempty). [S] https://raw.githubusercontent.com/tailscale/tailscale/main/ipn/ipnstate/ipnstate.go . Only consider `BackendState === 'Running'` and `Online === true`. `DNSName` ends with a trailing dot.
- CLI location [S] https://tailscale.com/kb/1080/cli : macOS App Store build `/Applications/Tailscale.app/Contents/MacOS/Tailscale`; macOS standalone: user installs launcher from Settings > CLI integration to `/usr/local/bin/tailscale` (needs `TAILSCALE_BE_CLI=1` for scripts); Windows: `tailscale.exe` (docs give no path; commonly `C:\Program Files\Tailscale\tailscale.exe` [I; ?]); Linux: on PATH. Check PATH first, then those fixed paths; absent = Tailscale features off, no error.
- LocalAPI (`/localapi/v0/status` over a Unix socket on Linux/macOS-standalone, named pipe on Windows) is an alternative to spawning the CLI; I could not find it in the KB pages fetched. [?]
- Cheap probe: for each online peer (skip the Self and mobile OS entries if desired), `fetch('https://<DNSName or first IPv4>:3100/api/ade-info')` with 1-1.5 s `AbortSignal.timeout`, concurrency ~16, using Node `tls.connect` with `rejectUnauthorized:false` just to read the fingerprint; or plain TCP connect to 3100 first (`net.connect` + timeout). Offline peers and Active:false peers are skipped. Run on demand, and rerun on `status` change; do not scan on a timer. Tailscale ACLs may block 3100, so a timeout means "not available", not an error. [I]
- Security note: Tailscale traffic is already WireGuard-encrypted; still pin the cert.

## 6. Electron safeStorage on Linux

- `safeStorage.getSelectedStorageBackend()` (Linux only) returns `basic_text` (unknown DE, or `--password-store=basic`), `gnome_libsecret`, `kwallet`/`kwallet5`/`kwallet6`, or `unknown` if called before `ready`. [S] https://www.electronjs.org/docs/latest/api/safe-storage
- With no secret store, data "will be unprotected" (hardcoded plaintext password) and the backend reads `basic_text`. `isEncryptionAvailable()` is deprecated in favour of `isAsyncEncryptionAvailable()`; on Linux it needs `ready`. `setUsePlainTextEncryption(true)` forces in-memory key when no manager is found. [S]
- Force libsecret on non-GNOME/KDE (e.g. Hyprland): `app.commandLine.appendSwitch('password-store', 'gnome-libsecret')` before `app.whenReady()`, or launch with `--password-store=gnome-libsecret`. Allowed values: `basic`, `gnome-libsecret`, `kwallet`, `kwallet5`, `kwallet6`. [S safe-storage page; the Electron command-line-switches page does not document it]
- Needs a running Secret Service provider (gnome-keyring, KeePassXC with Secret Service, kwallet's bridge) on D-Bus. If none is running or the keyring is locked, Chromium falls back or fails [I: behaviour on libsecret failure is [?]]; always check the backend after ready.
- Policy recommendation [I]: if backend is `basic_text`, refuse to store the device key silently; show "No system keyring found; the key will be stored without protection" and require an explicit choice, or keep the key in memory only (re-pair each launch). Do not store the pin and the key in the same secret.

## Biggest risk
The pairing exposure window and the WebSocket/header path: (a) `@serenity-kit/opaque` is a single-maintainer WASM wrapper with a pentest rather than a full cryptographic audit, and the cert-binding via `context` is our own construction (needs a test with a real MITM); (b) Electron's behaviour for `onBeforeSendHeaders` on WebSocket upgrades and cert-verify caching is not stated in the docs, so cookies plus an explicit wss test are required.
