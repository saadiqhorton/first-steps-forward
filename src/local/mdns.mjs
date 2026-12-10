// Local-network discovery: under `ade --remote`, ADE announces `_ade._tcp` so ADE Desktop can list
// it. The announcement is only a hint; the desktop confirms every hit with `GET /api/hello`. A
// loopback-only ADE never calls this, and a failure here (no multicast, a firewall) is logged once
// and never stops ADE.
import os from "node:os";

/** The mDNS service type, written `_ade._tcp` on the wire. */
export const SERVICE_TYPE = "ade";

/**
 * Announces ADE on the local network. Resolves to a handle whose `stop()` withdraws the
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
export async function advertiseAde({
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
          // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
          .catch(() => {})),
    };
  } catch (error) {
    log(`ADE could not announce itself on the local network: ${error?.message ?? error}`);
    // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
    await Promise.resolve(responder?.shutdown()).catch(() => {});
    return { advertised: false, stop: async () => {} };
  }
}
