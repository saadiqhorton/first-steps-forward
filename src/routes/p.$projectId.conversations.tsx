import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet, createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ConversationList } from "@/components/fsf/ConversationList";
import { ResizeHandle } from "@/components/fsf/resize/ResizeHandle";
import { paneBounds } from "@/components/fsf/resize/resizeMath.mjs";
import { useElementSize, useResizablePane } from "@/components/fsf/resize/useResizablePane";
import { useShell } from "@/components/fsf/shellContext";
import { RIGHT_TABS, type RightTab } from "@/lib/fsf/navigation";

const rightTabs = ["editor", ...RIGHT_TABS] as const satisfies readonly (RightTab | "editor")[];

const conversationsSearchSchema = z.object({
  completed: z.boolean().optional(),
  pane: z.enum(rightTabs).optional(),
  dialog: z.enum(["agents", "add-project"]).optional(),
});

export type ConversationsSearch = z.infer<typeof conversationsSearchSchema>;

export const Route = createFileRoute("/p/$projectId/conversations")({
  validateSearch: (search: Record<string, unknown>): ConversationsSearch => {
    const completedRaw = search["completed"];
    const completed =
      completedRaw === true || completedRaw === "true"
        ? true
        : completedRaw === false || completedRaw === "false"
          ? false
          : undefined;
    const parsed = conversationsSearchSchema.safeParse({
      completed,
      // The agent computer replaced the Preview tab; keep old links working.
      pane: search["pane"] === "preview" ? "computer" : search["pane"],
      dialog: search["dialog"],
    });
    return parsed.success ? parsed.data : {};
  },
  component: ConversationsLayout,
});

const LIST_PANEL = "conversations-list";
const MAIN_PANEL = "conversations-main";
const LIST_DEFAULT_FRACTION = 0.24;
const LIST_MIN_PX = 240;
const LIST_MAX_PX = 440;
const MAIN_MIN_PX = 360;
const SEAM_PX = 1;
const AUTO_COLLAPSE_THRESHOLD = 720;
const LIST_WIDTH_KEY = "fsf-conversations-list-width";

/** Below the auto-collapse breakpoint the split becomes one-pane-at-a-time. */
function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(`(max-width: ${AUTO_COLLAPSE_THRESHOLD - 1}px)`);
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  return narrow;
}

function ConversationsLayout() {
  const { registerListToggle } = useShell();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const { width } = useElementSize(wrapRef);
  const [collapsedList, setCollapsedList] = useState(false);
  const autoCollapsedRef = useRef(false);
  const prevNarrowRef = useRef(false);
  const isNarrow = useIsNarrow();

  // The list is sized in pixels, so resizing the shell's pane never rescales it.
  const listPane = useResizablePane({
    axis: "x",
    edge: "right",
    storageKey: LIST_WIDTH_KEY,
    ...paneBounds(width, { min: LIST_MIN_PX, max: LIST_MAX_PX, reserve: MAIN_MIN_PX + SEAM_PX }),
    defaultSize: width > 0 ? width * LIST_DEFAULT_FRACTION : null,
    paneRef: listRef,
    collapse: {
      collapsed: collapsedList,
      collapsedSize: 0,
      onCollapsedChange: (collapsed) => {
        setCollapsedList(collapsed);
        autoCollapsedRef.current = false;
      },
    },
    // One pane at a time below the breakpoint: the toggle switches between them.
    disabled: isNarrow,
  });

  const toggleList = useCallback(() => {
    setCollapsedList((collapsed) => !collapsed);
    // User manually toggled, reset auto-collapse tracking
    autoCollapsedRef.current = false;
  }, []);

  useEffect(() => {
    registerListToggle(toggleList);
    return () => registerListToggle(null);
  }, [registerListToggle, toggleList]);

  // Auto-collapse when the split's width crosses the threshold, and bring an
  // auto-collapsed list back when it grows again.
  const narrowSplit = width > 0 && width < AUTO_COLLAPSE_THRESHOLD;
  useEffect(() => {
    if (width <= 0 || narrowSplit === prevNarrowRef.current) return;
    prevNarrowRef.current = narrowSplit;
    if (narrowSplit) {
      if (!collapsedList) {
        setCollapsedList(true);
        autoCollapsedRef.current = true;
      }
    } else if (autoCollapsedRef.current) {
      setCollapsedList(false);
      autoCollapsedRef.current = false;
    }
  }, [width, narrowSplit, collapsedList]);

  const listOnly = isNarrow && !collapsedList;
  const listStyle = collapsedList
    ? { width: 0 }
    : listOnly
      ? { flex: "1 1 0" }
      : {
          width: listPane.size !== null ? `${listPane.size}px` : `${LIST_DEFAULT_FRACTION * 100}%`,
        };

  return (
    <div ref={wrapRef} className="flex min-h-0 min-w-0 flex-1">
      <div
        id={LIST_PANEL}
        ref={listRef}
        className="min-h-0 min-w-0 shrink-0 overflow-hidden"
        style={listStyle}
      >
        <ConversationList />
      </div>
      <ResizeHandle
        pane={listPane}
        id="seam-conversations-list"
        label="Resize conversation list"
        controls={LIST_PANEL}
      >
        <button
          type="button"
          aria-label={collapsedList ? "Show conversation list" : "Hide conversation list"}
          title={collapsedList ? "Show conversation list" : "Hide conversation list"}
          aria-expanded={!collapsedList}
          aria-controls={LIST_PANEL}
          onClick={toggleList}
          className="panel-collapse-handle"
          data-edge={isNarrow ? (collapsedList ? "right" : "left") : undefined}
          data-always-visible={collapsedList ? "true" : undefined}
        />
      </ResizeHandle>
      <div
        id={MAIN_PANEL}
        className={`min-h-0 min-w-0 overflow-hidden ${listOnly ? "w-0 flex-none" : "flex-1"}`}
      >
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
