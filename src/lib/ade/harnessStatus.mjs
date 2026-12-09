// @ts-check
// Picker and settings share one mapping from a detected agent row onto the
// install / update chip. Keep the wording here so a method ADE can run is
// always a button, and an unknowable source is the only static message.

const UPDATABLE = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "volta",
  "brew",
  "mise",
  "native",
  "script",
  "cargo",
  "pipx",
  "uv",
  "winget",
  "scoop",
]);

/**
 * @param {{ installMethod?: string, updateArgv?: string[] }} agent
 */
export function canUpdateHarness(agent) {
  if (Array.isArray(agent?.updateArgv) && agent.updateArgv.length >= 1) return true;
  return UPDATABLE.has(agent?.installMethod ?? "");
}

/**
 * @param {{
 *   custom?: boolean,
 *   installed?: boolean,
 *   installMethod?: string,
 *   updateAvailable?: boolean,
 *   latestVersion?: string,
 *   harness?: { install?: string, update?: string },
 *   updateHint?: string,
 *   installPath?: string,
 *   signedIn?: boolean,
 *   id?: string,
 * }} agent
 * @returns {{ kind: "ready" | "signin" | "install" | "update" | "other-update" | "missing", label: string }}
 */
export function pickerHarnessStatus(agent) {
  if (!agent.installed || agent.installMethod === "missing") {
    if (agent.custom && !agent.harness?.install) {
      return { kind: "missing", label: "Command not found" };
    }
    return { kind: "install", label: "Install" };
  }
  if (agent.updateAvailable && canUpdateHarness(agent)) {
    return {
      kind: "update",
      label: agent.latestVersion ? `Update to ${agent.latestVersion}` : "Update",
    };
  }
  if (agent.updateAvailable) {
    return {
      kind: "other-update",
      label:
        agent.updateHint ||
        `Update available. ADE cannot tell how ${agent.installPath ?? "this CLI"} was installed. Set an update command in settings.`,
    };
  }
  if (!agent.signedIn) {
    return { kind: "signin", label: agent.id === "opencode" ? "Sign in (optional)" : "Sign in" };
  }
  return { kind: "ready", label: "Ready" };
}
