export type ResizeAxis = "x" | "y";
export type ResizeEdge = "left" | "right" | "top" | "bottom";

export const KEYBOARD_STEP_PX: number;
export const MOVE_THRESHOLD_PX: number;
export function edgeSign(edge: ResizeEdge): 1 | -1;
export function clampSize(value: number, min: number, max: number, fallback?: number): number;
export function sizeFromDrag(
  startSize: number,
  startPos: number,
  pos: number,
  edge: ResizeEdge,
): number;
export function paneBounds(
  container: number,
  options: { min: number; max?: number; reserve?: number },
): { min: number; max: number };
export function shouldCollapse(rawSize: number, min: number): boolean;
export function parseStoredSize(raw: string | null | undefined): number | null;
export function keyboardDelta(
  key: string,
  axis: ResizeAxis,
  edge: ResizeEdge,
  step?: number,
): number | null;
