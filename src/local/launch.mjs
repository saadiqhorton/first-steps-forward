import { isLoopbackHost, resolveBindHost } from "./bind-host.mjs";
import { startFsfServer } from "./server.mjs";
import { DEFAULT_PORT } from "../shared/runtime-contract.mjs";

/**
 * Starts the production server for `scripts/start-local.mjs` and `bin/fsf.mjs`:
 * loopback unless FSF_HOST opts into another interface, which then REQUIRES a
 * non-empty FSF_TOKEN (see bind-host.mjs). Prints how to reach it.
 * @param {{ staticDir: string, port?: number, host?: string, env?: NodeJS.ProcessEnv, log?: (line: string) => void }} options
 *   `host` overrides FSF_HOST and is written back to `env.FSF_HOST`; the token rule applies either way.
 * @returns {Promise<{ server: import("node:http").Server, url: string }>}
 * @throws {Error} when the bind rule refuses the host
 */
export async function launchFsf({
  staticDir,
  port = DEFAULT_PORT,
  host: requested,
  env = process.env,
  log = console.log,
}) {
  const host = resolveBindHost(requested === undefined ? env : { ...env, FSF_HOST: requested });
  // The request guard reads FSF_HOST, so a host given on the command line must reach it too.
  if (requested !== undefined) env.FSF_HOST = host;
  const server = await startFsfServer({ host, port, staticDir });
  const { port: bound } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${bound}`;
  if (isLoopbackHost(host)) {
    log(`FSF is listening on ${url}`);
  } else {
    log(
      `FSF is listening on ${url} — token required from non-loopback clients (Authorization: Bearer <FSF_TOKEN>). Plain HTTP travels unencrypted; prefer a Tailscale address, or run \`tailscale serve --bg https / http://127.0.0.1:${bound}\` for HTTPS.`,
    );
  }
  return { server, url };
}
