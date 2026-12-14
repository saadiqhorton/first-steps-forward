export type ListPhase = "loading" | "empty" | "ready" | "error";
export type DialogPhase = "closed" | "editing" | "validating" | "failed" | "saved";
export type RowPhase = "idle" | "confirming" | "removing" | "removeFailed";
export type FailureKind = "missing-binary" | "timeout" | "protocol" | "handshake" | "invalid";
export type RuntimeKind = "ready" | "missing" | "unknown";

export type DialogState =
  | { phase: "closed" }
  | { phase: "editing"; mode: "add" | "edit" }
  | { phase: "validating"; mode: "add" | "edit" }
  | { phase: "failed"; mode: "add" | "edit"; failure: FailureKind; message: string }
  | { phase: "saved"; mode: "add" | "edit"; name: string };

export type DialogEvent =
  | { type: "open"; mode: "add" | "edit" }
  | { type: "submit" }
  | { type: "fail"; failure: FailureKind; message: string }
  | { type: "succeed"; name: string }
  | { type: "retry" }
  | { type: "close" };

export type RowState = { phase: RowPhase; message?: string };
export type RowEvent =
  | { type: "askRemove" }
  | { type: "cancelRemove" }
  | { type: "confirmRemove" }
  | { type: "removeFailed"; message: string }
  | { type: "removed" };

export const LIST_PHASES: readonly ListPhase[];
export const DIALOG_PHASES: readonly DialogPhase[];
export const ROW_PHASES: readonly RowPhase[];
export const FAILURE_KINDS: readonly FailureKind[];
export const RUNTIME_KINDS: readonly RuntimeKind[];
export const DIALOG_CLOSED: { phase: "closed" };
export const ROW_IDLE: RowState;

export function listPhase(query: {
  isPending?: boolean;
  isError?: boolean;
  count?: number;
}): ListPhase;
export function classifyFailure(
  error: { code?: string; message?: string } | null | undefined,
): FailureKind;
export function harnessRuntime(
  agent: { custom?: boolean; installed?: boolean; installMethod?: string } | null | undefined,
): RuntimeKind;
export function canCloseDialog(phase: DialogPhase): boolean;
export function reduceDialog(state: DialogState, event: DialogEvent): DialogState;
export function reduceRow(state: RowState, event: RowEvent): RowState;
