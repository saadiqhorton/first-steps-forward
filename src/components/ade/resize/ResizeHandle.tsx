import {
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { MOVE_THRESHOLD_PX, keyboardDelta } from "./resizeMath.mjs";
import type { ResizablePane } from "./useResizablePane";

/** A control inside the seam (the collapse button) that keeps its own clicks and keys. */
function childControl(event: {
  target: EventTarget;
  currentTarget: EventTarget;
}): HTMLElement | null {
  const target = event.target;
  if (target === event.currentTarget || !(target instanceof Element)) return null;
  return target.closest<HTMLElement>("button, a, input, select, textarea");
}

/**
 * The seam between a pane and its neighbour. It owns the drag (pointer capture), arrow-key
 * resizing in 16 px steps and double-click reset; children render inside it.
 */
export function ResizeHandle({
  pane,
  id,
  label,
  controls,
  className = "panel-seam",
  style,
  children,
}: {
  pane: ResizablePane;
  id?: string;
  label: string;
  /** The id of the pane this handle resizes. */
  controls?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const orientation = pane.axis === "x" ? "vertical" : "horizontal";
  const now = pane.collapsed ? pane.collapsedSize : pane.size;
  // A press on a control in the seam stays a click unless the pointer moves along the axis;
  // then it becomes a drag from where it went down. The control holds the pointer meanwhile, so
  // a fast first move still arrives here; the seam takes the capture over when the drag starts.
  const pressed = useRef<{ pointerId: number; at: number } | null>(null);
  const along = (event: ReactPointerEvent<HTMLElement>) =>
    pane.axis === "x" ? event.clientX : event.clientY;
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const control = childControl(event);
    if (control) {
      if (event.button !== 0 || pane.disabled) return;
      pressed.current = { pointerId: event.pointerId, at: along(event) };
      try {
        control.setPointerCapture(event.pointerId);
      } catch {
        // Without capture the press is still a click.
      }
      return;
    }
    pane.onPointerDown(event);
  };
  // The control losing its capture to the seam is not the end of the drag.
  const onLostPointerCapture = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) pane.onLostPointerCapture(event);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const press = pressed.current;
    if (press && press.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) pressed.current = null;
      else if (Math.abs(along(event) - press.at) > MOVE_THRESHOLD_PX) {
        pressed.current = null;
        pane.onPointerDown(event, press.at);
      }
    }
    pane.onPointerMove(event);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    pressed.current = null;
    pane.onPointerUp(event);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    const delta = keyboardDelta(event.key, pane.axis, pane.edge);
    if (delta === null) return;
    event.preventDefault();
    pane.nudge(delta);
  };
  const onDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (childControl(event)) return;
    pane.reset();
  };
  return (
    <div
      id={id}
      role="separator"
      aria-label={label}
      aria-controls={controls}
      aria-orientation={orientation}
      aria-valuenow={now === null ? undefined : Math.round(now)}
      aria-valuemin={pane.collapsible ? pane.collapsedSize : pane.min}
      aria-valuemax={Number.isFinite(pane.max) ? Math.round(pane.max) : undefined}
      // A disabled seam must not mark its child collapse button disabled too.
      aria-disabled={pane.disabled && !children ? true : undefined}
      tabIndex={pane.disabled ? -1 : 0}
      className={className}
      style={style}
      data-orientation={orientation}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={pane.onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onKeyDown={onKeyDown}
      onDoubleClick={onDoubleClick}
    >
      {children}
    </div>
  );
}
