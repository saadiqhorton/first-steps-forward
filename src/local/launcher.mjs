// How this ADE process was started, for Customize ADE's "Restart ADE":
// - under the `ade` supervisor (bin/fsf.mjs runs a kept version as a child):
//   FSF_SUPERVISED=1 plus an IPC channel; restarting asks the parent;
// - stock `ade` in one process: bin/fsf.mjs registers a hand-off with setLauncher();
// - anything else (`npm run dev`, `npm start`): nothing can restart ADE for the user.
// Stopping for good (POST /api/shutdown) goes through setStopper() the same way.

/** The IPC message a supervised ADE sends to be restarted on the current version. */
export const RESTART_MESSAGE = { type: "ade:restart" };

/** @type {import("./customize/switch.mjs").LauncherInfo | null} */
let registered = null;

/** bin/fsf.mjs: this process can restart itself on the kept version (or runs `--stock`). */
export function setLauncher(info) {
  registered = info;
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ send?: (message: unknown) => boolean }} [proc]
 * @returns {import("./customize/switch.mjs").LauncherInfo}
 */
export function currentLauncher(env = process.env, proc = process) {
  if (registered) return registered;
  if (env.FSF_SUPERVISED === "1" && typeof proc.send === "function")
    return {
      running: env.FSF_RUNNING_SHA || null,
      restart: () => {
        proc.send?.(RESTART_MESSAGE);
      },
    };
  return { running: null, restart: null, command: env.FSF_COMMAND || "fsf" };
}

/** The IPC message a supervised ADE sends to stop for good (POST /api/shutdown). */
export const STOP_MESSAGE = { type: "ade:stop" };

/** @type {(() => Promise<void> | void) | null} */
let stopper = null;

/**
 * bin/fsf.mjs: how this process stops for good (frees the port, stops ADE's services, exits).
 * Without one (`npm run dev`, `npm start`), POST /api/shutdown stops the services and exits.
 * @param {(() => Promise<void> | void) | null} fn
 */
export function setStopper(fn) {
  stopper = fn;
}

export function currentStopper() {
  return stopper;
}
