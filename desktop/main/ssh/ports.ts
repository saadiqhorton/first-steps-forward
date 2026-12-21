// Chooses the local port an SSH tunnel forwards onto. Pure apart from the injected probe: nothing
// here touches the network. The chooser only returns ports from 3200 to 3399, so 3100 (the default
// FSF port) can never be picked. A saved port is reused when nothing holds it or our own tunnel for
// this server does. A port held by anything else is never forwarded onto; a new free port is
// picked instead and the caller is told it changed, so it can save the new one.

export const LOCAL_PORT_MIN = 3200;
export const LOCAL_PORT_MAX = 3399;

export type LocalPortProbe = {
  /** True when nothing on this machine holds the port. */
  isFree: (port: number) => boolean;
  /** True when our own tunnel for this server holds the port. */
  isOwnTunnel: (port: number) => boolean;
};

/** `changed` is true whenever `port` differs from the saved value, including when none was saved. */
export type PortChoice = { port: number; changed: boolean };

export class NoFreeLocalPortError extends Error {
  readonly code = "no-free-local-port" as const;

  constructor() {
    super(
      `No free local port between ${LOCAL_PORT_MIN} and ${LOCAL_PORT_MAX}. Close a program that uses one of them and try again.`,
    );
    this.name = "NoFreeLocalPortError";
  }
}

const inRange = (port: number | null | undefined): port is number =>
  Number.isInteger(port) && (port as number) >= LOCAL_PORT_MIN && (port as number) <= LOCAL_PORT_MAX;

/**
 * The local port for a tunnel. Throws NoFreeLocalPortError when every port in the range is held by
 * something else, rather than falling back to a port outside the range.
 */
export function pickLocalPort(saved: number | null | undefined, probe: LocalPortProbe): PortChoice {
  if (inRange(saved) && (probe.isFree(saved) || probe.isOwnTunnel(saved))) {
    return { port: saved, changed: false };
  }
  for (let port = LOCAL_PORT_MIN; port <= LOCAL_PORT_MAX; port++) {
    if (probe.isFree(port)) return { port, changed: true };
  }
  throw new NoFreeLocalPortError();
}
