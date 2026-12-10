// Adapted from t3code (MIT), apps/web/src/hooks/useResizeDrag.ts
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createResizeDrag } from "./resizeDrag";
import {
  clampSize,
  parseStoredSize,
  shouldCollapse,
  type ResizeAxis,
  type ResizeEdge,
} from "./resizeMath.mjs";

export interface ResizablePaneCollapse {
  readonly collapsed: boolean;
  /** The pane's extent while collapsed (a rail, or 0). */
  readonly collapsedSize: number;
  readonly onCollapsedChange: (collapsed: boolean) => void;
}

export interface ResizablePaneOptions {
  readonly axis: ResizeAxis;
  /** The pane edge the handle sits on: "left" for a pane right of its handle, and so on. */
  readonly edge: ResizeEdge;
  readonly storageKey: string;
  readonly min: number;
  /** May be Infinity; below `min` it is treated as `min`. */
  readonly max: number;
  /** The size when nothing is stored; null while it cannot be known (container unmeasured). */
  readonly defaultSize: number | null;
  /** The element whose width (x) or height (y) the drag sets directly while it runs. */
  readonly paneRef: RefObject<HTMLElement | null>;
  /** A collapsible pane collapses when released below half its minimum. */
  readonly collapse?: ResizablePaneCollapse;
  readonly disabled?: boolean;
}

type HandlePointerEvent = ReactPointerEvent<HTMLElement>;

export interface ResizablePane {
  readonly axis: ResizeAxis;
  readonly edge: ResizeEdge;
  readonly min: number;
  readonly max: number;
  /** The committed size in px, clamped; null until storage and the default are known. */
  readonly size: number | null;
  readonly collapsible: boolean;
  readonly collapsed: boolean;
  readonly collapsedSize: number;
  readonly disabled: boolean;
  readonly setSize: (size: number) => void;
  /** Grows (positive) or shrinks the pane from the keyboard. */
  readonly nudge: (delta: number) => void;
  /** Forgets the stored size and returns to the default. */
  readonly reset: () => void;
  /** `from` starts the drag from an earlier press position (see `ResizeDrag.begin`). */
  readonly onPointerDown: (event: HandlePointerEvent, from?: number) => void;
  readonly onPointerMove: (event: HandlePointerEvent) => void;
  readonly onPointerUp: (event: HandlePointerEvent) => void;
  readonly onPointerCancel: (event: HandlePointerEvent) => void;
  readonly onLostPointerCapture: (event: HandlePointerEvent) => void;
}

function readStored(key: string): number | null {
  try {
    return parseStoredSize(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeStored(key: string, size: number | null): void {
  try {
    if (size === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(Math.round(size)));
  } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- Private mode or a full quota: the size still holds for this session
}

/**
 * A pane sized in pixels, clamped to [min, max], persisted at the end of a drag that moved.
 * Storage is read in a layout effect, so the first client render matches the prerendered
 * shell; until then `size` is null and the host renders its CSS fallback.
 */
export function useResizablePane(options: ResizablePaneOptions): ResizablePane {
  const { axis, edge, storageKey, min, defaultSize, paneRef, collapse, disabled = false } = options;
  const max = Math.max(min, options.max);
  const [stored, setStored] = useState<{ key: string; size: number | null } | null>(null);

  useLayoutEffect(() => {
    setStored({ key: storageKey, size: readStored(storageKey) });
  }, [storageKey]);

  const wanted = stored?.key === storageKey ? (stored.size ?? defaultSize) : null;
  const size = wanted === null ? null : clampSize(wanted, min, max, defaultSize ?? min);
  const collapsed = collapse?.collapsed ?? false;
  const collapsedSize = collapse?.collapsedSize ?? 0;

  const [drag] = useState(createResizeDrag);
  useEffect(() => () => drag.end(), [drag]);
  // Bounds change mid-drag when the window or a neighbour resizes; re-apply the pointer.
  useLayoutEffect(() => drag.refresh({ min, max }), [drag, min, max]);

  const commit = useCallback((key: string, next: number) => {
    setStored({ key, size: next });
    writeStored(key, next);
  }, []);

  const applyToPane = (px: number) => {
    paneRef.current?.style.setProperty(axis === "x" ? "width" : "height", `${px}px`);
  };

  const onPointerDown = (event: HandlePointerEvent, from?: number) => {
    if (disabled || size === null) return;
    const startKey = storageKey;
    const startSize = size;
    const startCollapsed = collapsed;
    let expanded = !startCollapsed;
    drag.begin(
      event,
      {
        size: startCollapsed ? collapsedSize : startSize,
        axis,
        edge,
        bounds: { min, max },
        resize(clamped, raw) {
          if (!expanded) {
            // A collapsed pane opens once the pointer has pulled it past the collapse line.
            if (shouldCollapse(raw, min)) return;
            expanded = true;
            collapse?.onCollapsedChange(false);
          }
          applyToPane(clamped);
        },
        finish(clamped, raw, moved) {
          if (collapse && moved && shouldCollapse(raw, min)) {
            // Keep the last width, so showing the pane again restores it.
            if (expanded) {
              applyToPane(startSize);
              collapse.onCollapsedChange(true);
            }
            return;
          }
          if (moved && expanded) commit(startKey, clamped);
          else if (expanded) applyToPane(startSize);
        },
      },
      from,
    );
  };

  return {
    axis,
    edge,
    min,
    max,
    size,
    collapsible: collapse !== undefined,
    collapsed,
    collapsedSize,
    disabled,
    setSize: (next) => commit(storageKey, clampSize(next, min, max, size ?? min)),
    nudge: (delta) => {
      if (disabled || size === null) return;
      if (collapsed) {
        if (delta > 0) collapse?.onCollapsedChange(false);
        return;
      }
      commit(storageKey, clampSize(size + delta, min, max, size));
    },
    reset: () => {
      if (disabled) return;
      setStored({ key: storageKey, size: null });
      writeStored(storageKey, null);
      if (collapsed) collapse?.onCollapsedChange(false);
    },
    onPointerDown,
    onPointerMove: drag.onPointerMove,
    onPointerUp: drag.onPointerUp,
    onPointerCancel: drag.onPointerCancel,
    onLostPointerCapture: drag.onLostPointerCapture,
  };
}

/** The element's content-box size, kept current with a ResizeObserver; 0×0 until measured. */
export function useElementSize(ref: RefObject<HTMLElement | null>): {
  width: number;
  height: number;
} {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const apply = (width: number, height: number) =>
      setSize((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    const rect = element.getBoundingClientRect();
    apply(rect.width, rect.height);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) apply(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}
