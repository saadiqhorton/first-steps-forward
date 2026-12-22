// IPC channel names and payload validators. The main process validates every message
// (sender and payload) before acting on it; these validators are the payload half.
import type { Rect } from "./types.ts";

export const CH = {
  getState: "shell:get-state",
  state: "shell:state",
  connectAddress: "shell:connect-address",
  open: "shell:open",
  home: "shell:home",
  retry: "shell:retry",
  disconnect: "shell:disconnect",
  forget: "shell:forget",
  pair: "shell:pair",
  cancelPair: "shell:cancel-pair",
  forgetAndPair: "shell:forget-and-pair",
  removeFromRail: "shell:remove-from-rail",
  removeSaved: "shell:remove-saved",
  sshAnswer: "shell:ssh-answer",
  sshAsk: "shell:ssh-ask",
  sshKeySetup: "shell:ssh-key-setup",
  startLocal: "shell:start-local",
  stopLocal: "shell:stop-local",
  setViewport: "shell:set-viewport",
  snapshot: "shell:snapshot",
  setViewHidden: "shell:set-view-hidden",
  setAutoUpdate: "shell:set-auto-update",
  checkUpdate: "shell:check-update",
  confirmUpdateSource: "shell:confirm-update-source",
  downloadUpdate: "shell:download-update",
  installUpdate: "shell:install-update",
  checkServerUpdates: "shell:check-server-updates",
  updateServer: "shell:update-server",
  updateChoice: "shell:update-choice",
  serverAgents: "shell:server-agents",
  serverModels: "shell:server-models",
  titleBarColors: "shell:title-bar-colors",
} as const;

const ID = /^[a-z0-9-]{1,64}$/;

export function isServerId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export function isAddressText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 2048;
}

export function isPromptId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

/** FSF's own limits: 8 to 1024 characters (the server checks again). */
export function isPassword(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1024;
}

/** A sign-in answer: a typed secret (no line break), or null for Cancel. */
export function isSignInAnswer(value: unknown): value is string | null {
  return value === null || (isPassword(value) && !/[\r\n]/.test(value));
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

const MAX_COORD = 100_000;
const isCoord = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MAX_COORD;

export function isRect(value: unknown): value is Rect {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return (
    Object.keys(r).length === 4 && isCoord(r["x"]) && isCoord(r["y"]) && isCoord(r["width"]) && isCoord(r["height"])
  );
}

/** rgb()/rgba() with integer channels, as the renderer computes it from a token. */
export function isRgbColor(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/.test(value)
  );
}

const TEXT = /^[\w .:/@+-]{1,200}$/;

/** A retry/skip/stay choice from the shell: strict shapes, short text. */
export function isUpdateChoice(value: unknown): value is import("./types.ts").UpdateChoice {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  const text = (x: unknown) => typeof x === "string" && TEXT.test(x);
  if (v["action"] === "stay") return keys.length === 1;
  if (v["action"] === "skip") return keys.length === 2 && text(v["changeId"]);
  if (v["action"] !== "retry" || !text(v["changeId"])) return false;
  return keys.every((k) => ["action", "changeId", "agentId", "model"].includes(k)) && ["agentId", "model"].every((k) => v[k] === undefined || text(v[k]));
}
