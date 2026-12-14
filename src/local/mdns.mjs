// Local-network discovery: under `fsf --remote`, FSF announces `_fsf._tcp` so First Steps
// Forward Desktop can list it. The announcement is only a hint; the desktop confirms every hit
// with `GET /api/hello`. A loopback-only FSF never calls this, and a failure here (no multicast,
// a firewall) is logged once and never stops FSF.
import os from "node:os";

/** The mDNS service type, written `_fsf._tcp` on the wire. */
export const SERVICE_TYPE = "fsf";

/**
 * Announces FSF on the local network. Resolves to a handle whose `stop()` withdraws the
 * announcement (sending goodbye packets) and never rejects; on failure it logs once and resolves
 * to a handle whose `stop()` does nothing.
 * @param {{
 *   port: number,
 *   version: string,
 *   name?: string,
 *   log?: (line: string) => void,
 *   getResponder?: () => { createService: (options: object) => { advertise: () => Promise<void>, destroy: () => Promise<void> }, shutdown: () => Promise<void> },
 * }} options  `getResponder` is injectable for tests; by default it loads @homebridge/ciao.
 * @returns {Promise<{ advertised: boolean, stop: () => Promise<void> }>}
 */
export async function advertiseFsf({
  port,
  version,
  name = os.hostname(),
  log = console.error,
  getResponder,
}) {
  let responder;
  try {
    getResponder ??= (await import("@homebridge/ciao")).getResponder;
    responder = getResponder();
    const service = responder.createService({
      name,
      type: SERVICE_TYPE,
      port,
      txt: { v: version, name },
    });
    await service.advertise();
    let stopped;
    return {
      advertised: true,
      stop: () =>
        (stopped ??= Promise.resolve()
          .then(() => service.destroy())
          .then(() => responder.shutdown())
          .catch(() => {})),
    };
  } catch (error) {
    log(`FSF could not announce itself on the local network: ${error?.message ?? error}`);
    await Promise.resolve(responder?.shutdown()).catch(() => {});
    return { advertised: false, stop: async () => {} };
  }
}
