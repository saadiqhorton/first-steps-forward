// Pure size math for resizable panes. Sizes are CSS pixels; nothing here measures the DOM.

/** Keyboard resizing moves the seam this many pixels per arrow press. */
export const KEYBOARD_STEP_PX = 16;

/** A drag counts as a resize only once the pointer has moved more than this. */
export const MOVE_THRESHOLD_PX = 2;

/**
 * +1 when moving the pointer toward larger coordinates grows the pane (its handle is on its
 * right or bottom edge), −1 when it shrinks it (handle on the pane's left or top edge).
 */
export function edgeSign(edge) {
  return edge === "left" || edge === "top" ? -1 : 1;
}

/** `value` within [min, max]; a non-finite value is `fallback`. `max` below `min` yields `min`. */
export function clampSize(value, min, max, fallback = min) {
  const size = Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(Math.max(min, max), size));
}

/** The raw (unclamped) size after the pointer moved from `startPos` to `pos`. */
export function sizeFromDrag(startSize, startPos, pos, edge) {
  return startSize + (pos - startPos) * edgeSign(edge);
}

/**
 * The pane's bounds in a container of `container` px. `reserve` is what the rest of the
 * container must keep (the main column's floor plus the handle). An unmeasured container
 * (0 or less) only applies the static `max`, so a stored size is not crushed to `min`.
 */
export function paneBounds(container, { min, max = Infinity, reserve = 0 }) {
  if (!(container > 0)) return { min, max: Math.max(min, max) };
  return { min, max: Math.max(min, Math.min(max, container - reserve)) };
}

/** A collapsible pane collapses when released below half its minimum. */
export function shouldCollapse(rawSize, min) {
  return rawSize < min / 2;
}

/** A stored size string as a positive finite number, or null. */
export function parseStoredSize(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The size change for an arrow key on a handle, or null for other keys. Arrows move the seam:
 * a seam with a pane to its right grows that pane when it moves left.
 */
export function keyboardDelta(key, axis, edge, step = KEYBOARD_STEP_PX) {
  const back = axis === "x" ? "ArrowLeft" : "ArrowUp";
  const forward = axis === "x" ? "ArrowRight" : "ArrowDown";
  if (key !== back && key !== forward) return null;
  return (key === back ? -step : step) * edgeSign(edge);
}
