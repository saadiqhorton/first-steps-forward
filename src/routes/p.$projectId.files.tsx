import { useCallback, useEffect, useRef, useState, lazy, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { X } from "lucide-react";
import { FilesExplorer } from "@/components/ade/files/FilesExplorer";
import { FilesHome } from "@/components/ade/files/FilesHome";
import { clearEditorDraft, listDirtyDraftPaths } from "@/components/ade/files/editorDrafts";
import { createEditorFile, deleteEditorFile } from "@/lib/ade/editorApi";
import { editorFileIcon } from "@/components/ade/files/editorIcons";
import { MediaTab } from "@/components/ade/files/MediaTab";
import { mediaKindOf } from "@/shared/media-types.mjs";
import { askConfirm } from "@/lib/ade/userNotices";
import { ResizeHandle } from "@/components/ade/resize/ResizeHandle";
import { paneBounds } from "@/components/ade/resize/resizeMath.mjs";
import { useElementSize, useResizablePane } from "@/components/ade/resize/useResizablePane";
import { pageTitle } from "@/shared/product-name.mjs";

const FileTab = lazy(() =>
  import("@/components/ade/files/FileTab").then((module) => ({ default: module.FileTab })),
);

export const Route = createFileRoute("/p/$projectId/files")({
  head: () => ({ meta: [{ title: pageTitle("Files") }] }),
  component: FilesPage,
});

const EXPLORER_PANEL = "files-explorer";
const MAIN_PANEL = "files-main";
const EXPLORER_DEFAULT_FRACTION = 0.22;
const EXPLORER_MIN_PX = 200;
const EXPLORER_MAX_PX = 420;
/** The editor keeps at least this share of the split. */
const MAIN_MIN_FRACTION = 0.4;
const SEAM_PX = 1;
const EXPLORER_WIDTH_KEY = "ade-files-explorer-width";

type TabsState = { open: string[]; active: "home" | string };

function tabsStorageKey(projectId: string) {
  return `ade-files-tabs:${projectId}`;
}

function readTabs(projectId: string): TabsState {
  try {
    const raw = sessionStorage.getItem(tabsStorageKey(projectId));
    if (!raw) return { open: [], active: "home" };
    const parsed = JSON.parse(raw) as Partial<TabsState>;
    const open = Array.isArray(parsed.open)
      ? parsed.open.filter((path): path is string => typeof path === "string")
      : [];
    const active =
      parsed.active === "home" ||
      (typeof parsed.active === "string" && open.includes(parsed.active))
        ? parsed.active
        : "home";
    return { open, active };
  } catch {
    return { open: [], active: "home" };
  }
}

function writeTabs(projectId: string, state: TabsState) {
  try {
    sessionStorage.setItem(tabsStorageKey(projectId), JSON.stringify(state));
  } catch {
    // Ignore quota / private-mode failures.
  }
}

function FilesPage() {
  const { projectId } = Route.useParams();
  const queryClient = useQueryClient();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const explorerRef = useRef<HTMLDivElement | null>(null);
  const { width } = useElementSize(wrapRef);
  const explorerPane = useResizablePane({
    axis: "x",
    edge: "right",
    storageKey: EXPLORER_WIDTH_KEY,
    ...paneBounds(width, {
      min: EXPLORER_MIN_PX,
      max: EXPLORER_MAX_PX,
      reserve: width * MAIN_MIN_FRACTION + SEAM_PX,
    }),
    defaultSize: width > 0 ? width * EXPLORER_DEFAULT_FRACTION : null,
    paneRef: explorerRef,
  });
  const [tabs, setTabs] = useState<TabsState>(() => readTabs(projectId));
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(
    () => new Set(listDirtyDraftPaths(projectId, readTabs(projectId).open)),
  );
  const [revealFolder, setRevealFolder] = useState<string | null>(null);
  const [entriesRevision, setEntriesRevision] = useState(0);

  useEffect(() => {
    const next = readTabs(projectId);
    setTabs(next);
    setDirtyPaths(new Set(listDirtyDraftPaths(projectId, next.open)));
    setRevealFolder(null);
  }, [projectId]);

  useEffect(() => {
    writeTabs(projectId, tabs);
  }, [projectId, tabs]);

  useEffect(() => {
    if (dirtyPaths.size === 0) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirtyPaths.size]);

  const openFile = useCallback((path: string) => {
    setTabs((previous) => {
      const open = previous.open.includes(path) ? previous.open : [...previous.open, path];
      return { open, active: path };
    });
  }, []);

  const goHome = useCallback(() => {
    setTabs((previous) => ({ ...previous, active: "home" }));
  }, []);

  const refreshFileLists = useCallback(
    async (path?: string) => {
      await queryClient.invalidateQueries({ queryKey: ["entries", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["entry-previews", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["documents", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["document-previews", projectId] });
      if (path) await queryClient.invalidateQueries({ queryKey: ["file", projectId, path] });
      setEntriesRevision((value) => value + 1);
    },
    [projectId, queryClient],
  );

  const forgetFile = useCallback(
    (path: string) => {
      clearEditorDraft(projectId, path);
      setTabs((previous) => {
        const index = previous.open.indexOf(path);
        const open = previous.open.filter((entry) => entry !== path);
        let active = previous.active;
        if (previous.active === path) {
          active = open[Math.min(index, open.length - 1)] ?? "home";
        }
        return { open, active };
      });
      setDirtyPaths((previous) => {
        if (!previous.has(path)) return previous;
        const next = new Set(previous);
        next.delete(path);
        return next;
      });
    },
    [projectId],
  );

  const createFile = useCallback(
    async (path: string) => {
      const created = await createEditorFile(projectId, path);
      await refreshFileLists(created.path);
      openFile(created.path);
    },
    [openFile, projectId, refreshFileLists],
  );

  const removeFile = useCallback(
    async (path: string) => {
      const confirmed = await askConfirm({
        title: `Delete ${path}?`,
        description: dirtyPaths.has(path)
          ? "Unsaved changes will be discarded. This cannot be undone."
          : "This cannot be undone.",
        confirmLabel: "Delete",
      });
      if (!confirmed) return false;
      await deleteEditorFile(projectId, path);
      forgetFile(path);
      await refreshFileLists(path);
      return true;
    },
    [dirtyPaths, forgetFile, projectId, refreshFileLists],
  );

  const closeFile = useCallback(
    async (path: string) => {
      if (
        dirtyPaths.has(path) &&
        !(await askConfirm({
          title: `Discard unsaved changes in ${path}?`,
          confirmLabel: "Discard",
        }))
      )
        return;
      forgetFile(path);
    },
    [dirtyPaths, forgetFile],
  );

  const onDirtyChange = useCallback((path: string, dirty: boolean) => {
    setDirtyPaths((previous) => {
      const has = previous.has(path);
      if (dirty === has) return previous;
      const next = new Set(previous);
      if (dirty) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);

  const homeActive = tabs.active === "home";

  return (
    <div ref={wrapRef} className="flex min-h-0 min-w-0 flex-1">
      <div
        id={EXPLORER_PANEL}
        ref={explorerRef}
        className="min-h-0 min-w-0 shrink-0 overflow-hidden"
        style={{
          width:
            explorerPane.size !== null
              ? `${explorerPane.size}px`
              : `${EXPLORER_DEFAULT_FRACTION * 100}%`,
        }}
      >
        <FilesExplorer
          projectId={projectId}
          activePath={homeActive ? null : tabs.active}
          dirtyPaths={dirtyPaths}
          homeActive={homeActive}
          revealFolder={revealFolder}
          entriesRevision={entriesRevision}
          onOpenFile={openFile}
          onGoHome={goHome}
          onCreateFile={createFile}
          onRemoveFile={removeFile}
        />
      </div>
      <ResizeHandle
        pane={explorerPane}
        id="seam-files-explorer"
        label="Resize file explorer"
        controls={EXPLORER_PANEL}
      />
      <div id={MAIN_PANEL} className="min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          <div
            className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-border bg-surface"
            aria-label="Open files"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={homeActive}
              onClick={goHome}
              className={`shrink-0 border-b-2 px-3 text-sm leading-[normal] ${
                homeActive
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              Home
            </button>
            {tabs.open.map((path) => {
              const active = tabs.active === path;
              return (
                <div
                  key={path}
                  className={`flex shrink-0 items-stretch border-b-2 ${
                    active
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground"
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={path}
                    onClick={() => setTabs((previous) => ({ ...previous, active: path }))}
                    className="flex items-center gap-1.5 pl-3 pr-1 font-mono text-caption hover:text-foreground"
                  >
                    {editorFileIcon(path)}
                    <span>{path.split("/").at(-1)}</span>
                    {dirtyPaths.has(path) && (
                      <span className="ed-dirty-dot" aria-label="Unsaved changes" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Close ${path}`}
                    title={`Close ${path}`}
                    onClick={() => closeFile(path)}
                    className="mr-1 grid size-5 place-items-center self-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                  >
                    <X size={12} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>

          <div className={`${homeActive ? "flex" : "hidden"} min-h-0 flex-1 flex-col`}>
            <FilesHome
              projectId={projectId}
              onOpenFile={openFile}
              onRevealFolder={setRevealFolder}
              onCreateFile={createFile}
              onRemoveFile={removeFile}
            />
          </div>

          {tabs.open.map((path) =>
            mediaKindOf(path) ? (
              <MediaTab
                key={path}
                projectId={projectId}
                path={path}
                visible={tabs.active === path}
              />
            ) : (
              <Suspense
                key={path}
                fallback={
                  <div className="grid min-h-0 flex-1 place-items-center font-mono text-(length:--text-xs) text-muted-foreground">
                    Opening file…
                  </div>
                }
              >
                <FileTab
                  projectId={projectId}
                  path={path}
                  visible={tabs.active === path}
                  onDirtyChange={onDirtyChange}
                />
              </Suspense>
            ),
          )}
        </div>
      </div>
    </div>
  );
}
