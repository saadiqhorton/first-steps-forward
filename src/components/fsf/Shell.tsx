import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import {
  PanelBottom,
  PanelBottomClose,
  PanelBottomOpen,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  projectIdFromPath,
  projectSectionFromPath,
  RIGHT_TABS,
  type RightTab,
} from "@/lib/fsf/navigation";
import { useAppPathname } from "@/lib/fsf/useAppPathname";
import { isRightRailTabActive, isRightTabVisible, isAssistantPath } from "@/lib/fsf/rightPane.mjs";
import { useActiveProjectSelection, useFsfState } from "@/lib/fsf/store";
import type { Project } from "@/lib/fsf/types";
import { AddProjectDialog } from "./AddProjectDialog";
import { AgentsDialog } from "./AgentsDialog";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { SectionFade } from "./motion";
import { AgentComputerPane } from "./AgentComputerPane";
import { BrowserMiniPlayer } from "./browser/BrowserMiniPlayer";
import { BrowserPreviewProvider } from "./browser/BrowserPreviewProvider";
import { BROWSER_OPEN_EVENT } from "@/lib/fsf/browser/openInPreview.mjs";
import { PROCESSES_OPEN_EVENT } from "@/lib/fsf/openProcesses.mjs";
import { ProcessesPane } from "@/components/fsf/processes/ProcessesPane";
import { RightPaneHostContext } from "./rightPaneContext";
import { RightPaneTabs } from "./RightPaneTabs";
import { rightPaneTabsFor } from "./rightPaneTabs";
import { RightRail } from "./RightRail";
import type { ComputerTone, RightDock } from "./rightPaneTypes";
import { SectionTabs } from "./SectionTabs";
import { ShellContext, type ShellDialog } from "./shellContext";
import { TopBar } from "./TopBar";
import { ResizeHandle } from "./resize/ResizeHandle";
import { paneBounds } from "./resize/resizeMath.mjs";
import { useElementSize, useResizablePane, type ResizablePane } from "./resize/useResizablePane";

const DOCK_PREF_KEY = "fsf-right-dock";
const RIGHT_WIDTH_KEY = "fsf-right-pane-width";
const BOTTOM_HEIGHT_KEY = "fsf-right-pane-height";
const RIGHT_COLLAPSED_KEY = "fsf-right-pane-collapsed";

// Split desk: give the live computer a useful starting size beside the task.
// A stored size (set by dragging) takes precedence.
const DEFAULT_RIGHT_FRACTION = 0.44;
const DEFAULT_BOTTOM_FRACTION = 0.38;
const RIGHT_MIN_PX = 300;
const BOTTOM_MIN_PX = 180;
/** The rail a collapsed pane leaves behind. */
const COLLAPSED_PX = 40;
/** The seam's visible line (`--border-width-hairline`). */
const SEAM_PX = 1;

/** The main column's floor beside a side-docked pane. */
const MAIN_MIN_PX = 480;
/** The main column's floor above a bottom-docked pane. */
const MAIN_MIN_HEIGHT_PX = 200;
/**
 * The narrowest window where the pane can sit beside the page: both floors plus the sash. The
 * top bar's `lg` (1024px) layout is a different question; tying the dock to it sent the pane to
 * the bottom in FSF Desktop beside its server rail, in snapped windows and at high zoom.
 */
const SIDE_DOCK_MIN_PX = MAIN_MIN_PX + RIGHT_MIN_PX + 40;

/**
 * Tracks whether the window is at least `px` CSS px wide. Renders `true` on the server and
 * during the first client render (so hydration matches), then reconciles in an effect.
 */
function useMinWidth(px: number): boolean {
  const [matches, setMatches] = useState(true);
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia(`(min-width: ${px}px)`);
    const apply = () => setMatches(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [px]);
  return matches;
}

function PaneSeam({
  pane,
  side,
  onToggleCollapsed,
  collapsed,
  collapseLabel,
  expandLabel,
}: {
  pane: ResizablePane;
  side: "right" | "bottom";
  onToggleCollapsed: () => void;
  collapsed: boolean;
  collapseLabel: string;
  expandLabel: string;
}) {
  const label = collapsed ? expandLabel : collapseLabel;
  return (
    <ResizeHandle
      pane={pane}
      id="seam-shell-right"
      controls="shell-right"
      label={side === "right" ? "Resize right pane" : "Resize bottom panel"}
    >
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={!collapsed}
        aria-controls="shell-right"
        onClick={onToggleCollapsed}
        className="panel-collapse-handle"
        data-always-visible={collapsed ? "true" : undefined}
      >
        {side === "right" ? (
          collapsed ? (
            <PanelRightOpen className="size-3.5" aria-hidden strokeWidth={1.5} />
          ) : (
            <PanelRightClose className="size-3.5" aria-hidden strokeWidth={1.5} />
          )
        ) : collapsed ? (
          <PanelBottomOpen className="size-3.5" aria-hidden strokeWidth={1.5} />
        ) : (
          <PanelBottomClose className="size-3.5" aria-hidden strokeWidth={1.5} />
        )}
      </button>
    </ResizeHandle>
  );
}

/**
 * Appends a persistent DOM node (owned by `ShellInner`) into the pane and
 * removes it on cleanup. The node itself is never destroyed, so whatever
 * React portals into it (terminal, computer viewer) survives collapsing and
 * switching between the side and bottom dock.
 */
function PaneSlot({ el }: { el: HTMLDivElement }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.appendChild(el);
    return () => {
      if (el.parentNode === container) container.removeChild(el);
    };
  }, [el]);
  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    />
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [rightHost, setRightHost] = useState<HTMLDivElement | null>(null);
  const pathname = useAppPathname();
  const conversationId = useRouterState({
    select: (state) =>
      (state.matches.at(-1)?.params as { sessionId?: string } | undefined)?.sessionId ?? null,
  });
  const routeProjectId = projectIdFromPath(pathname);
  const { projects, activeProjectId } = useFsfState((state) => ({
    projects: state.projects,
    activeProjectId: state.activeProjectId,
  }));
  const [, setSelectedProjectId] = useActiveProjectSelection();
  const activeProject =
    projects.find((project) => project.id === routeProjectId) ??
    projects.find((project) => project.id === activeProjectId) ??
    projects[0];
  useEffect(() => {
    if (routeProjectId && projects.some((project) => project.id === routeProjectId))
      setSelectedProjectId(routeProjectId);
  }, [projects, routeProjectId, setSelectedProjectId]);

  return (
    <RightPaneHostContext.Provider value={rightHost}>
      <BrowserPreviewProvider projectId={activeProject?.id ?? null} sessionId={conversationId}>
        <ShellInner activeProject={activeProject} onRightHostChange={setRightHost}>
          {children}
        </ShellInner>
      </BrowserPreviewProvider>
    </RightPaneHostContext.Provider>
  );
}

function ShellInner({
  children,
  activeProject,
  onRightHostChange,
}: {
  children: ReactNode;
  activeProject: Project | undefined;
  onRightHostChange: (host: HTMLDivElement | null) => void;
}) {
  const sessions = useFsfState((state) => state.sessions);
  const processes = useFsfState((state) => state.processes);
  const processCount = processes.filter(
    (proc) => proc.projectId === activeProject?.id && proc.status !== "stopped",
  ).length;
  const navigate = useNavigate();
  const router = useRouter();
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const pathname = useAppPathname();
  // Animate the section that is actually rendered. Requested location changes
  // before pending route code loads, while matches still show the outgoing page.
  const sectionKey = useRouterState({
    select: (s) =>
      (s.matches.at(-1)?.pathname ?? s.resolvedLocation?.pathname ?? "/")
        .split("/")
        .slice(0, 4)
        .join("/"),
  });
  const activeSessionId = useRouterState({
    select: (s) => (s.matches.at(-1)?.params as { sessionId?: string } | undefined)?.sessionId,
  });
  // Workflows, Skills, Processes and the workspace are spaces of their own.
  // The right pane belongs to a running session, so those sections take the
  // whole window. Derive this from the matched routes as well as the URL: on a
  // direct load the prerendered shell's router can briefly report `/` while the
  // real route is already matched.
  const focusedSection = projectSectionFromPath(pathname);
  const fullWidthMatch = useRouterState({
    select: (state) =>
      state.matches.some((match) => {
        if (match.pathname === "/workspace" || match.pathname.startsWith("/workspace/"))
          return true;
        const section = projectSectionFromPath(match.pathname);
        return section === "workflows" || section === "skills" || section === "processes";
      }),
  });
  // The right pane is the one thing a workspace route may keep: Luna's chat uses it for its
  // Activity tab, while every other workspace page stays full width.
  const fullWidthSection =
    !isAssistantPath(pathname) &&
    (pathname === "/" ||
      focusedSection === "workflows" ||
      focusedSection === "skills" ||
      focusedSection === "processes" ||
      fullWidthMatch ||
      pathname.startsWith("/workspace"));
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const [tabPreference, setRightTab] = useState<RightTab>("computer");
  // Tabs this route can fill. Luna's chat hides Diff and Terminal, so its pane cannot show an
  // empty diff or open a project terminal behind a read-only conversation.
  const rightPaneTabs = useMemo(() => rightPaneTabsFor(pathname), [pathname]);
  const rightTab: RightTab = rightPaneTabs.some((tab) => tab.id === tabPreference)
    ? tabPreference
    : "activity";
  const [dialog, setDialog] = useState<ShellDialog | null>(null);
  const [terminalOpened, setTerminalOpened] = useState(false);
  const [terminalClosing, setTerminalClosing] = useState(false);
  const [terminalCloseError, setTerminalCloseError] = useState("");
  const [computerTone, setComputerTone] = useState<ComputerTone>("idle");
  const activityTabRef = useRef<HTMLButtonElement | null>(null);
  const sessionPaneActive = rightTab === "activity" || rightTab === "diff";
  const terminalCloseRef = useRef<(() => Promise<void>) | null>(null);
  const listToggleRef = useRef<(() => void) | null>(null);

  const registerTerminalClose = useCallback((close: (() => Promise<void>) | null) => {
    terminalCloseRef.current = close;
  }, []);

  const openDialog = useCallback((d: ShellDialog) => setDialog(d), []);
  const toggleList = useCallback(() => {
    listToggleRef.current?.();
  }, []);
  const registerListToggle = useCallback((fn: (() => void) | null) => {
    listToggleRef.current = fn;
  }, []);

  const openTerminal = () => {
    setTerminalCloseError("");
    setTerminalOpened(true);
    setRightTab("terminal");
  };
  const closeTerminal = async () => {
    if (terminalClosing) return;
    setTerminalClosing(true);
    setTerminalCloseError("");
    try {
      await terminalCloseRef.current?.();
      setRightTab((current) => (current === "terminal" ? "activity" : current));
      setTerminalOpened(false);
      activityTabRef.current?.focus();
    } catch (error) {
      setTerminalCloseError(
        `${error instanceof Error ? error.message : "Could not close terminal."} Click X to retry.`,
      );
    } finally {
      setTerminalClosing(false);
    }
  };

  const selectTab = (tab: RightTab) => {
    // A route that hides a tab (Luna's chat hides Diff and Terminal) must not open it from a
    // stale shortcut or event.
    if (!rightPaneTabs.some((candidate) => candidate.id === tab)) return;
    if (tab === "terminal" && !terminalOpened) {
      openTerminal();
      return;
    }
    setRightTab(tab);
  };

  const [HostTerminal, setHostTerminal] = useState<ComponentType<{
    projectId: string;
    projectName: string;
    projectPath: string;
    visible: boolean;
    registerClose: (close: (() => Promise<void>) | null) => void;
  }> | null>(null);

  const activeSession = sessions.find(
    (session) => session.id === activeSessionId && session.projectId === activeProject?.id,
  );

  useEffect(() => {
    if (!terminalOpened) return;
    let active = true;
    import("./HostTerminalPane").then(({ HostTerminalPane }) => {
      if (active) setHostTerminal(() => HostTerminalPane);
    });
    return () => {
      active = false;
    };
  }, [terminalOpened]);

  const isDesktop = useMinWidth(1024);
  const sideFits = useMinWidth(SIDE_DOCK_MIN_PX);

  // Dock preference: "side" or "bottom", persisted in localStorage. Too narrow
  // for the page and the pane side by side, it is bottom-docked regardless.
  const [dockPref, setDockPref] = useState<RightDock>("side");
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(DOCK_PREF_KEY);
      if (stored === "side" || stored === "bottom") setDockPref(stored);
    } catch {
      // Private mode etc. — keep the default.
    }
  }, []);
  const setDock = useCallback((next: RightDock) => {
    setDockPref(next);
    try {
      window.localStorage.setItem(DOCK_PREF_KEY, next);
    } catch {
      // Storage may be full or disabled; the in-memory pref still applies.
    }
  }, []);
  const effectiveDock: RightDock = sideFits ? dockPref : "bottom";

  const [collapsedRight, setCollapsedRight] = useState(false);
  const [collapseLoaded, setCollapseLoaded] = useState(false);
  const collapsedBeforeFullWidth = useRef(false);
  const wasFullWidth = useRef(fullWidthSection);
  // A hidden pane stays hidden across reloads. Read before paint, after hydration.
  useLayoutEffect(() => {
    let stored = false;
    try {
      stored = window.localStorage.getItem(RIGHT_COLLAPSED_KEY) === "true";
    } catch {
      // Private mode etc. — start expanded.
    }
    collapsedBeforeFullWidth.current = stored;
    setCollapsedRight(stored);
    setCollapseLoaded(true);
  }, []);
  useEffect(() => {
    if (!collapseLoaded) return;
    try {
      window.localStorage.setItem(RIGHT_COLLAPSED_KEY, String(collapsedRight));
    } catch {
      // Storage may be full or disabled; the in-memory state still applies.
    }
  }, [collapsedRight, collapseLoaded]);

  // The pane is sized in pixels; the main column takes the rest and keeps its floor.
  const dockRef = useRef<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const dockSize = useElementSize(dockRef);
  const paneCollapse = {
    collapsed: collapsedRight,
    collapsedSize: COLLAPSED_PX,
    onCollapsedChange: setCollapsedRight,
  };
  const sideBounds = paneBounds(dockSize.width, {
    min: RIGHT_MIN_PX,
    reserve: MAIN_MIN_PX + SEAM_PX,
  });
  const sidePane = useResizablePane({
    axis: "x",
    edge: "left",
    storageKey: RIGHT_WIDTH_KEY,
    ...sideBounds,
    defaultSize: dockSize.width > 0 ? dockSize.width * DEFAULT_RIGHT_FRACTION : null,
    paneRef,
    collapse: paneCollapse,
    disabled: fullWidthSection || effectiveDock !== "side",
  });
  const bottomBounds = paneBounds(dockSize.height, {
    min: BOTTOM_MIN_PX,
    reserve: MAIN_MIN_HEIGHT_PX + SEAM_PX,
  });
  const bottomPane = useResizablePane({
    axis: "y",
    edge: "top",
    storageKey: BOTTOM_HEIGHT_KEY,
    ...bottomBounds,
    defaultSize: dockSize.height > 0 ? dockSize.height * DEFAULT_BOTTOM_FRACTION : null,
    paneRef,
    collapse: paneCollapse,
    disabled: fullWidthSection || effectiveDock !== "bottom",
  });
  const activePane = effectiveDock === "side" ? sidePane : bottomPane;

  // Workspace chat is global. Keep its shortcuts available from every project,
  // while leaving normal typing and browser shortcuts untouched.
  const returnPath = useRef<string | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Read the browser URL in the handler: the router snapshot can still be
      // the prerendered `/` on the first load, and a stale return path would
      // send Escape back to home instead of the page the user left.
      const here = typeof window === "undefined" ? pathname : window.location.pathname;
      const target = event.target as HTMLElement | null;
      const editing =
        !!target &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        // Closing the assistant returns to the project or page the user left.
        if (!here.startsWith("/workspace")) returnPath.current = here;
        void navigate({ to: "/workspace/assistant" });
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.key === "\\" &&
        here.startsWith("/workspace/assistant")
      ) {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("fsf:assistant-toggle-history"));
      } else if (!editing && event.key === "Escape" && here.startsWith("/workspace/assistant")) {
        const back = returnPath.current;
        returnPath.current = null;
        void navigate({ to: back ?? "/workspace" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, pathname]);

  // A link from chat or the terminal brings the browser tab forward.
  useEffect(() => {
    const open = () => {
      setRightTab("computer");
      setCollapsedRight(false);
    };
    window.addEventListener(BROWSER_OPEN_EVENT, open);
    return () => window.removeEventListener(BROWSER_OPEN_EVENT, open);
  }, []);

  const expandRight = useCallback(() => setCollapsedRight(false), []);
  const selectTabAndExpand = (tab: RightTab) => {
    selectTab(tab);
    expandRight();
  };

  useEffect(() => {
    const open = () => {
      setRightTab("processes");
      setCollapsedRight(false);
    };
    window.addEventListener(PROCESSES_OPEN_EVENT, open);
    return () => window.removeEventListener(PROCESSES_OPEN_EVENT, open);
  }, []);

  // Consume `pane` / `dialog` search params once, then strip them from the URL.
  useEffect(() => {
    // The agent browser replaced the Preview tab; keep old links working.
    const paneRaw = search["pane"] === "preview" ? "computer" : search["pane"];
    const dialogRaw = search["dialog"];
    const obsoleteEditor = paneRaw === "editor";
    const pane =
      typeof paneRaw === "string" && RIGHT_TABS.includes(paneRaw as RightTab)
        ? (paneRaw as RightTab)
        : undefined;
    const nextDialog =
      dialogRaw === "agents" || dialogRaw === "add-project" ? dialogRaw : undefined;
    if (!pane && !nextDialog && !obsoleteEditor) return;

    // Read the router's current location, the same snapshot `search` came from.
    // `pathname` from useAppPathname lags a navigation by one effect, and replacing
    // with it sent a link from the Processes page straight back to that page.
    // `window.location` can lag too: on a redirect (/agents) it still held the old
    // path, and replacing with it undid the redirect.
    const currentPath = router.state.location.pathname;
    if (pane && isRightTabVisible(currentPath, pane)) {
      if (pane === "terminal") setTerminalOpened(true);
      setRightTab(pane);
      // The link asked to see this tab, so show the pane even if it was collapsed,
      // including on the way back from a full-window page.
      collapsedBeforeFullWidth.current = false;
      setCollapsedRight(false);
    }
    if (nextDialog) setDialog(nextDialog);

    // Strip across heterogeneous route search schemas (Shell sits above all routes).
    const params = new URLSearchParams(searchStr.startsWith("?") ? searchStr.slice(1) : searchStr);
    params.delete("pane");
    params.delete("dialog");
    const nextSearch = params.toString();
    router.history.replace(`${currentPath}${nextSearch ? `?${nextSearch}` : ""}`);
  }, [search, searchStr, router]);
  const collapseRight = useCallback(() => setCollapsedRight(true), []);
  const toggleRight = useCallback(() => setCollapsedRight((collapsed) => !collapsed), []);
  const railSelect = (tab: RightTab) => {
    selectTabAndExpand(tab);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (activeProject?.id) {
          void navigate({
            to: "/p/$projectId/conversations",
            params: { projectId: activeProject.id },
          });
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        toggleList();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleRight();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, toggleList, toggleRight, activeProject?.id]);

  const shellContextValue = {
    rightTab,
    selectTab: selectTabAndExpand,
    openDialog,
    toggleList,
    registerListToggle,
  };

  // One persistent element, created on the client after mount, that holds the
  // whole pane body. It's portaled into and then DOM-reparented (via
  // `PaneSlot`) into the pane, so switching dock or
  // collapsing never unmounts the terminal session or the computer viewer
  // inside it. Starting from `null` keeps the first client render identical
  // to the server's (which never has a `document`), avoiding a hydration
  // mismatch; the element appears a tick later, once mounted.
  const [paneEl, setPaneEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "flex h-full min-h-0 min-w-0 flex-col overflow-hidden";
    setPaneEl(el);
  }, []);

  const dockToggle = sideFits && (
    <button
      type="button"
      aria-label={dockPref === "side" ? "Dock to bottom" : "Dock to side"}
      title={dockPref === "side" ? "Dock to bottom" : "Dock to side"}
      onClick={() => setDock(dockPref === "side" ? "bottom" : "side")}
      className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
    >
      {dockPref === "side" ? (
        <PanelBottom className="size-3.5" aria-hidden />
      ) : (
        <PanelRight className="size-3.5" aria-hidden />
      )}
    </button>
  );
  const collapseButton = (
    <button
      type="button"
      aria-label="Collapse right panel"
      title="Collapse right panel"
      onClick={collapseRight}
      className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
    >
      {effectiveDock === "side" ? (
        <PanelRightClose className="size-3.5" aria-hidden />
      ) : (
        <PanelBottomClose className="size-3.5" aria-hidden />
      )}
    </button>
  );

  const paneContent = (
    <>
      {/* Actions live outside RightPaneTabs' own overflow-x-auto tab row so
          the collapse button can never scroll out of view on a narrow pane.
          RightPaneTabs nests its `role=tablist` row a level deep (inside a
          `@container` div), so `[&_[role=tablist]]:border-b-0` reaches in and
          drops its inner border — this wrapper's border is the only one drawn. */}
      <div className="flex h-9 shrink-0 items-stretch border-b border-border bg-surface [&_[role=tablist]]:border-b-0">
        <div className="min-w-0 flex-1">
          <RightPaneTabs
            tab={rightTab}
            tabs={rightPaneTabs}
            onSelect={selectTab}
            terminalOpened={terminalOpened}
            terminalClosing={terminalClosing}
            onCloseTerminal={closeTerminal}
            processCount={processCount}
            activityTabRef={activityTabRef}
          />
        </div>
        <div className="flex shrink-0 items-center gap-0.5 pr-1.5 pl-1">
          {dockToggle}
          {collapseButton}
        </div>
      </div>

      <div
        id="right-session-panel"
        role="tabpanel"
        aria-labelledby={rightTab === "diff" ? "right-diff-tab" : "right-activity-tab"}
        className={`min-h-0 flex-1 ${sessionPaneActive ? "flex" : "hidden"}`}
      >
        <div
          ref={onRightHostChange}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          aria-label={rightTab === "diff" ? "Diff" : "Activity"}
        />
      </div>

      <div
        id="right-computer-panel"
        role="tabpanel"
        aria-labelledby="right-computer-tab"
        className={`min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto ${rightTab === "computer" ? "flex" : "hidden"}`}
      >
        {activeProject ? (
          <AgentComputerPane
            project={activeProject}
            session={activeSession}
            dock={effectiveDock}
            active={isRightRailTabActive(rightTab, "computer", collapsedRight)}
            onToneChange={setComputerTone}
          />
        ) : (
          <div className="grid flex-1 place-items-center px-5 text-center font-mono text-caption text-muted-foreground">
            Add a project to give agents a browser.
          </div>
        )}
      </div>

      <div
        id="right-processes-panel"
        role="tabpanel"
        aria-labelledby="right-processes-tab"
        className={`min-h-0 min-w-0 flex-1 overflow-hidden ${rightTab === "processes" ? "flex" : "hidden"}`}
      >
        {activeProject ? (
          <ProcessesPane projectId={activeProject.id} active={rightTab === "processes"} />
        ) : (
          <div className="grid flex-1 place-items-center px-5 text-center font-mono text-caption text-muted-foreground">
            Add a project to keep its processes.
          </div>
        )}
      </div>

      {terminalOpened && (
        <div
          id="right-terminal-panel"
          role="tabpanel"
          aria-labelledby="right-terminal-tab"
          className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${rightTab === "terminal" ? "flex" : "hidden"}`}
        >
          {terminalCloseError && (
            <div
              role="alert"
              className="absolute bottom-10 left-3 right-3 z-10 border border-(--color-terminal-prompt)/40 bg-[var(--color-terminal-alert)] px-2 py-1 font-mono text-2xs text-(--color-terminal-prompt)"
            >
              {terminalCloseError}
            </div>
          )}
          {activeProject && HostTerminal ? (
            <HostTerminal
              key={activeProject.id}
              projectId={activeProject.id}
              projectName={activeProject.name}
              projectPath={activeProject.path}
              visible={isRightRailTabActive(rightTab, "terminal", collapsedRight)}
              registerClose={registerTerminalClose}
            />
          ) : (
            <div className="grid flex-1 place-items-center bg-(--color-terminal-bg) px-5 text-center font-mono text-caption text-white/60">
              <TextShimmer active={!!activeProject}>
                {activeProject ? "Opening terminal…" : "Add a project to open a terminal."}
              </TextShimmer>
            </div>
          )}
        </div>
      )}
    </>
  );

  const railOrientation = effectiveDock === "side" ? "vertical" : "horizontal";
  // Toggle the class on <body> rather than on the shell's JSX. The prerendered
  // shell is rendered at `/`, and a host attribute changed during hydration can
  // be dropped, which left deep-linked Workflows/Skills/Processes split with an
  // empty right pane. A layout effect writes the browser-owned node before the
  // next paint and keeps the React markup identical on both sides of hydration.
  //
  // Remember whether the user had collapsed the pane before a full-window page
  // and restore that exact intent when they come back (a shortcut pressed while
  // the pane was hidden must not change it).
  useLayoutEffect(() => {
    if (fullWidthSection && !wasFullWidth.current) {
      collapsedBeforeFullWidth.current = collapsedRight;
    }
    const root = document.body;
    root.classList.toggle("shell-full-width", fullWidthSection);
    document.documentElement.removeAttribute("data-shell-boot");
    if (!fullWidthSection && wasFullWidth.current) {
      setCollapsedRight(collapsedBeforeFullWidth.current);
    }
    wasFullWidth.current = fullWidthSection;
    return () => root.classList.remove("shell-full-width");
  }, [fullWidthSection, collapsedRight]);

  const rail = (
    <RightRail
      orientation={railOrientation}
      tab={rightTab}
      tabs={rightPaneTabs}
      computerTone={computerTone}
      onSelect={railSelect}
      onExpand={expandRight}
      dock={effectiveDock}
    />
  );

  // Collapsed panel body: the portaled pane content stays mounted (just
  // hidden) so the terminal/computer never reconnect, while the rail — kept
  // outside the portal so it renders directly in the pane — takes its place.
  const panelBody = (
    <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <div
        className={
          collapsedRight ? "hidden" : "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        }
      >
        {paneEl && <PaneSlot el={paneEl} />}
      </div>
      {collapsedRight && rail}
    </div>
  );

  // Before the dock is measured (the prerendered shell, the first client render) the pane
  // takes its default share in CSS; afterwards it is exact pixels.
  const paneExtent = collapsedRight
    ? `${COLLAPSED_PX}px`
    : activePane.size !== null
      ? `${activePane.size}px`
      : `${(effectiveDock === "side" ? DEFAULT_RIGHT_FRACTION : DEFAULT_BOTTOM_FRACTION) * 100}%`;
  const paneStyle = effectiveDock === "side" ? { width: paneExtent } : { height: paneExtent };

  return (
    <ShellContext.Provider value={shellContextValue}>
      <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
        <TopBar isDesktop={isDesktop} />
        <SectionTabs />

        <div
          ref={dockRef}
          className={`flex min-h-0 min-w-0 flex-1 ${effectiveDock === "side" ? "flex-row" : "flex-col"}`}
        >
          <div id="shell-main" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <SectionFade
              sectionKey={sectionKey}
              className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
              {children}
            </SectionFade>
          </div>
          <PaneSeam
            pane={activePane}
            side={effectiveDock === "side" ? "right" : "bottom"}
            onToggleCollapsed={toggleRight}
            collapsed={collapsedRight}
            collapseLabel={effectiveDock === "side" ? "Hide right pane" : "Hide bottom panel"}
            expandLabel={effectiveDock === "side" ? "Show right pane" : "Show bottom panel"}
          />
          <div
            id="shell-right"
            ref={paneRef}
            className="min-h-0 min-w-0 shrink-0 overflow-hidden"
            style={paneStyle}
          >
            {panelBody}
          </div>
        </div>

        <AddProjectDialog
          open={dialog === "add-project"}
          onOpenChange={(open) => setDialog(open ? "add-project" : null)}
        />
        <AgentsDialog
          open={dialog === "agents"}
          onOpenChange={(open) => setDialog(open ? "agents" : null)}
        />
      </div>
      <BrowserMiniPlayer dock={effectiveDock} />
      {paneEl && createPortal(paneContent, paneEl)}
    </ShellContext.Provider>
  );
}
