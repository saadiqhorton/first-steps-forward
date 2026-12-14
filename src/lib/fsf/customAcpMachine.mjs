// @ts-check
// Explicit states for custom ACP harnesses: the settings list, the add/edit
// dialog (including handshake), and each row's remove flow. UI renders these
// phases; it does not invent extra ones.

/** @typedef {"loading" | "empty" | "ready" | "error"} ListPhase */
/** @typedef {"closed" | "editing" | "validating" | "failed" | "saved"} DialogPhase */
/** @typedef {"idle" | "confirming" | "removing" | "removeFailed"} RowPhase */
/** @typedef {"missing-binary" | "timeout" | "protocol" | "handshake" | "invalid"} FailureKind */
/** @typedef {"ready" | "missing" | "unknown"} RuntimeKind */

/** @typedef {{ phase: "closed" }} DialogClosed */
/** @typedef {{ phase: "editing", mode: "add" | "edit" }} DialogEditing */
/** @typedef {{ phase: "validating", mode: "add" | "edit" }} DialogValidating */
/** @typedef {{ phase: "failed", mode: "add" | "edit", failure: FailureKind, message: string }} DialogFailed */
/** @typedef {{ phase: "saved", mode: "add" | "edit", name: string }} DialogSaved */
/** @typedef {DialogClosed | DialogEditing | DialogValidating | DialogFailed | DialogSaved} DialogState */

/** @typedef {{ type: "open", mode: "add" | "edit" }} DialogOpen */
/** @typedef {{ type: "submit" }} DialogSubmit */
/** @typedef {{ type: "fail", failure: FailureKind, message: string }} DialogFail */
/** @typedef {{ type: "succeed", name: string }} DialogSucceed */
/** @typedef {{ type: "retry" }} DialogRetry */
/** @typedef {{ type: "close" }} DialogClose */
/** @typedef {DialogOpen | DialogSubmit | DialogFail | DialogSucceed | DialogRetry | DialogClose} DialogEvent */

/** @typedef {{ phase: RowPhase, message?: string }} RowState */
/** @typedef {{ type: "askRemove" } | { type: "cancelRemove" } | { type: "confirmRemove" } | { type: "removeFailed", message: string } | { type: "removed" }} RowEvent */

export const LIST_PHASES = /** @type {const} */ (["loading", "empty", "ready", "error"]);
export const DIALOG_PHASES = /** @type {const} */ ([
  "closed",
  "editing",
  "validating",
  "failed",
  "saved",
]);
export const ROW_PHASES = /** @type {const} */ (["idle", "confirming", "removing", "removeFailed"]);
export const FAILURE_KINDS = /** @type {const} */ ([
  "missing-binary",
  "timeout",
  "protocol",
  "handshake",
  "invalid",
]);
export const RUNTIME_KINDS = /** @type {const} */ (["ready", "missing", "unknown"]);

export const DIALOG_CLOSED = /** @type {DialogClosed} */ ({ phase: "closed" });
export const ROW_IDLE = /** @type {RowState} */ ({ phase: "idle" });

const FAILURE_SET = new Set(FAILURE_KINDS);

/**
 * Settings list: query pending, no rows, rows, or the query failed.
 * @param {{ isPending?: boolean, isError?: boolean, count?: number }} query
 * @returns {ListPhase}
 */
export function listPhase(query) {
  if (query.isPending) return "loading";
  if (query.isError) return "error";
  if (!query.count) return "empty";
  return "ready";
}

/**
 * Map an API or handshake error onto a designed failure panel.
 * Prefers `error.code` from `/api/custom-acp`; falls back to the message so
 * older payloads still classify.
 * @param {{ code?: string, message?: string } | null | undefined} error
 * @returns {FailureKind}
 */
export function classifyFailure(error) {
  const code = error?.code;
  if (typeof code === "string" && FAILURE_SET.has(code)) return /** @type {FailureKind} */ (code);
  const message = String(error?.message ?? "");
  if (/not on PATH|not available|absolute path|without a shell/i.test(message))
    return "missing-binary";
  if (/within 15 seconds|timed out|did not complete the ACP handshake/i.test(message))
    return "timeout";
  if (/protocol version/i.test(message)) return "protocol";
  if (/exited .+ before finishing the ACP handshake/i.test(message)) return "handshake";
  return "invalid";
}

/**
 * @param {{ custom?: boolean, installed?: boolean, installMethod?: string } | null | undefined} agent
 * @returns {RuntimeKind}
 */
export function harnessRuntime(agent) {
  if (!agent) return "unknown";
  if (!agent.installed || agent.installMethod === "missing") return "missing";
  return "ready";
}

/** Handshake in flight cannot be dismissed; every other phase can. */
export function canCloseDialog(phase) {
  return phase !== "validating";
}

/**
 * @param {DialogState} state
 * @param {DialogEvent} event
 * @returns {DialogState}
 */
export function reduceDialog(state, event) {
  switch (event.type) {
    case "open":
      return { phase: "editing", mode: event.mode };
    case "submit":
      if (state.phase !== "editing" && state.phase !== "failed") return state;
      return { phase: "validating", mode: state.mode };
    case "fail":
      if (state.phase !== "validating") return state;
      return {
        phase: "failed",
        mode: state.mode,
        failure: event.failure,
        message: event.message,
      };
    case "succeed":
      if (state.phase !== "validating") return state;
      return { phase: "saved", mode: state.mode, name: event.name };
    case "retry":
      if (state.phase !== "failed") return state;
      return { phase: "editing", mode: state.mode };
    case "close":
      if (!canCloseDialog(state.phase)) return state;
      return DIALOG_CLOSED;
    default:
      return state;
  }
}

/**
 * @param {RowState} state
 * @param {RowEvent} event
 * @returns {RowState}
 */
export function reduceRow(state, event) {
  switch (event.type) {
    case "askRemove":
      if (state.phase !== "idle" && state.phase !== "removeFailed") return state;
      return { phase: "confirming" };
    case "cancelRemove":
      return ROW_IDLE;
    case "confirmRemove":
      if (state.phase !== "confirming") return state;
      return { phase: "removing" };
    case "removeFailed":
      if (state.phase !== "removing") return state;
      return { phase: "removeFailed", message: event.message };
    case "removed":
      return ROW_IDLE;
    default:
      return state;
  }
}
