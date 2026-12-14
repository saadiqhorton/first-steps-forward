# Development

## Run from source

Clone the repository and install its development dependencies:

```sh
npm install
npm run dev
```

Open `http://127.0.0.1:3100`. The development server listens on loopback and uses the same port as the installed `ade` command. To run both, give the development server a separate port with `npm run dev -- --port <n>`. To run the built Node server for local or remote access:

```sh
npm run build
npm start
```

`npm run app` does both. Use it, rather than `npm run dev`, when you work _in_ ADE instead of on it: the development server loads hundreds of unbundled files and React's much slower development build, and it restarts when a file under `src/local/` changes.

That server listens on `127.0.0.1:3100` (override with `PORT=... npm start`). To share a source checkout with your other devices the easy way, run `node bin/ade.mjs --remote` after `npm run build` (see [Remote access](remote-access.md)); the rest of this paragraph describes the manual settings it uses. It stays loopback-only unless you explicitly opt in: set `ADE_HOST` (or pass `ade --host`) to a LAN/Tailscale interface address (or `0.0.0.0`) **and** `ADE_TOKEN` to a non-empty secret (`openssl rand -hex 16`); without a token `scripts/start-local.mjs` refuses to listen on a non-loopback address and exits 1. In exposed mode every `/api` request from a non-loopback client must prove the token — as `Authorization: Bearer <ADE_TOKEN>` for scripts, or via an `HttpOnly` `ade_auth` cookie that the UI's token gate obtains by POSTing the token to `/api/auth` once (wrong tokens get 401). A specific `ADE_HOST` also compares the request's Host header against that address as a DNS-rebinding fence; `ADE_HOST=0.0.0.0` (or `::`) spans every interface and accepts any Host name, with the token remaining the gate. Loopback clients — the agent CLIs and ADE on this machine — are exempt from the token either way. Plain HTTP carries the token in the clear, so prefer a Tailscale address, or keep the default loopback bind and front it with `tailscale serve --bg https / http://127.0.0.1:3100`: requests then arrive from the local proxy and the remote browser gets HTTPS. Without `ADE_TOKEN` the proxy is the only gate; with it, proxied browsers must prove the token too (a tailnet can include other people). Opening any ADE page with `?token=<ADE_TOKEN>` signs that browser in the same way, then reloads the page without the token so it does not stay in the address bar.

## Architecture

ADE is a TanStack Start/React app. A small Node local-service module is mounted into Vite dev/preview and the self-hosted Node server: `src/local/ade-local.mjs` holds the request guard and the shared state, each area's API routes live in `src/local/routes/`, and larger services have their own modules (`dev-server.mjs`, `agent-status.mjs`, `remote.mjs` and others). Agent adapters are isolated in `src/local/adapters/` so additional CLIs can be added without changing UI state. The service owns project registration, Git inspection/diffs, task persistence, child-process lifecycle, CLI streaming, checks, and development servers. The browser receives scoped invalidations over Server-Sent Events and loads session details and logs on demand; Browser storage is not the source of truth.

## Checks

```sh
npm run typecheck
npm run lint
npm run build
npm run token-audit
npm test
npm run desktop:check
npm run self-update-handoff:check
```

The last one needs Java. See [Desktop development](desktop.md) for the desktop app.
