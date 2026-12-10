// Adapted from t3code (MIT), apps/web/src/hooks/useResizeDrag.ts
import {
  MOVE_THRESHOLD_PX,
  clampSize,
  sizeFromDrag,
  type ResizeAxis,
  type ResizeEdge,
} from "./resizeMath.mjs";

export interface ResizeBounds {
  readonly min: number;
  readonly max: number;
}

/** What a drag needs, fixed at pointer-down. */
export interface ResizeSession {
  size: number;
  axis: ResizeAxis;
  edge: ResizeEdge;
  bounds: ResizeBounds;
  /** Live update; `clamped` is in bounds, `raw` keeps the pointer's intent. */
  resize: (clamped: number, raw: number) => void;
  /** Runs once when the drag ends; `moved` is false for a press without a real move. */
  finish: (clamped: number, raw: number, moved: boolean) => void;
}

/** The parts of a pointer event the drag reads; React's and the DOM's both fit. */
interface DragPointerEvent {
  readonly pointerId: number;
  readonly button: number;
  readonly buttons: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly currentTarget: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
}

interface ActiveDrag {
  session: ResizeSession;
  target: HTMLElement;
  pointerId: number;
  start: number;
  pending: number;
  clamped: number;
  raw: number;
  moved: boolean;
  frame: number | null;
  onBlur: () => void;
}

export interface ResizeDrag {
  /**
   * Starts a drag on the handle under the pointer (left button only). `from` is where the
   * pointer went down when the drag starts on a later move (a press on a control in the seam).
   */
  begin(event: DragPointerEvent, session: ResizeSession, from?: number): boolean;
  onPointerMove(event: DragPointerEvent): void;
  onPointerUp(event: DragPointerEvent): void;
  onPointerCancel(event: DragPointerEvent): void;
  onLostPointerCapture(event: DragPointerEvent): void;
  /** Re-applies the pointer against new bounds (window or neighbour resized mid-drag). */
  refresh(bounds: ResizeBounds): void;
  /** Ends any drag where it is (the handle unmounted). */
  end(): void;
  active(): boolean;
}

const position = (event: DragPointerEvent, axis: ResizeAxis) =>
  axis === "x" ? event.clientX : event.clientY;

/**
 * A pointer drag that resizes along one edge. The handle captures the pointer, so the drag
 * follows it anywhere (outside the page included) and ends on pointerup, pointercancel, lost
 * capture or window blur. Nothing listens on the document and nothing hit-tests.
 */
export function createResizeDrag(): ResizeDrag {
  let drag: ActiveDrag | null = null;

  const flush = () => {
    const active = drag;
    if (!active) return;
    const { session } = active;
    if (Math.abs(active.pending - active.start) > MOVE_THRESHOLD_PX) active.moved = true;
    active.raw = sizeFromDrag(session.size, active.start, active.pending, session.edge);
    active.clamped = clampSize(active.raw, session.bounds.min, session.bounds.max, session.size);
    session.resize(active.clamped, active.raw);
  };

  const finish = () => {
    const active = drag;
    if (!active) return;
    if (active.frame !== null) cancelAnimationFrame(active.frame);
    window.removeEventListener("blur", active.onBlur);
    flush();
    // Releasing capture can dispatch lostpointercapture synchronously; the drag is over first.
    drag = null;
    try {
      if (active.target.hasPointerCapture(active.pointerId)) {
        active.target.releasePointerCapture(active.pointerId);
      }
    } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- The pointer is already gone
    delete active.target.dataset["resizeState"];
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    active.session.finish(active.clamped, active.raw, active.moved);
  };

  const end = (event: DragPointerEvent, usePosition: boolean) => {
    const active = drag;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (usePosition) active.pending = position(event, active.session.axis);
    finish();
  };

  return {
    begin(event, session, from) {
      if (drag || (from === undefined ? event.button !== 0 : (event.buttons & 1) === 0)) {
        return false;
      }
      const target = event.currentTarget;
      if (!(target instanceof HTMLElement)) return false;
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      const at = position(event, session.axis);
      const start = from ?? at;
      const onBlur = () => finish();
      window.addEventListener("blur", onBlur);
      drag = {
        session,
        target,
        pointerId: event.pointerId,
        start,
        pending: at,
        clamped: session.size,
        raw: session.size,
        moved: Math.abs(at - start) > MOVE_THRESHOLD_PX,
        frame: null,
        onBlur,
      };
      target.dataset["resizeState"] = "active";
      document.body.style.cursor = session.axis === "x" ? "col-resize" : "row-resize";
      document.body.style.userSelect = "none";
      return true;
    },
    onPointerMove(event) {
      const active = drag;
      if (!active || active.pointerId !== event.pointerId) return;
      event.preventDefault();
      active.pending = position(event, active.session.axis);
      if (active.frame !== null) return;
      active.frame = requestAnimationFrame(() => {
        active.frame = null;
        flush();
      });
    },
    onPointerUp: (event) => end(event, true),
    onPointerCancel: (event) => end(event, false),
    onLostPointerCapture: (event) => end(event, false),
    refresh(bounds) {
      if (!drag) return;
      drag.session.bounds = bounds;
      flush();
    },
    end: finish,
    active: () => drag !== null,
  };
}
