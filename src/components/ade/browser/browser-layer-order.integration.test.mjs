// Chromium checks that overlapping browser chrome layers keep their intended
// order. Uses elementFromPoint with pointer-events forced on so
// pointer-events:none overlays still participate.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { ensureTestTmp } from "../../../../scripts/run-tests.mjs";

const executablePath =
  process.env.ADE_TEST_CHROMIUM ||
  ["/usr/bin/chromium", "/usr/local/bin/google-chrome", "/usr/bin/google-chrome"].find((file) =>
    existsSync(file),
  );

test(
  "overlapping browser chrome layers keep their intended order",
  { skip: !executablePath || !existsSync(executablePath), timeout: 90_000 },
  async (t) => {
    const root = await mkdtemp(path.join(ensureTestTmp(), "layer-order-"));
    const source = path.resolve("src");
    await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
    await writeFile(
      path.join(root, "store.js"),
      `export const useAde = () => ({ steer: async () => {}, state: { sessions: [] } });
export const useAdeState = (selector) => selector({ agents: [] });
export const uploadAttachment = async () => ({ id: "attachment" });`,
    );
    await writeFile(
      path.join(root, "index.html"),
      '<div id="root"></div><script type="module" src="/fixture.jsx"></script>',
    );
    await writeFile(
      path.join(root, "fixture.jsx"),
      `
import React, {useCallback, useMemo, useState} from "react";
import {createRoot} from "react-dom/client";
import {BrowserSurface} from "@/components/ade/browser/BrowserSurface";
import {BrowserMiniPlayer} from "@/components/ade/browser/BrowserMiniPlayer";
import {
  BrowserPreviewStateContext,
  BrowserPreviewFrameContext,
} from "@/components/ade/browser/browserPreviewContext";
import {
  BrowserPlacementContext,
  BrowserMiniPlayerContext,
} from "@/components/ade/browser/browserPresentationContext";
import {ShellContext} from "@/components/ade/shellContext";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {BROWSER_ZOOM_EVENT} from "@/lib/ade/browser/openInPreview.mjs";
import "@/styles.css";

const noop = async () => true;
function base(overrides) {
  return {
    projectId: "project", sessionId: "session",
    status: { available: true }, statusError: null, streamStatus: "open", streamError: null,
    nav: { url: "http://example.test/", title: "Example", loading: false, canGoBack: false, canGoForward: false, error: null, fileNotShown: null, opened: true },
    tabs: { activeId: "tab-1", tabs: [{ id: "tab-1", url: "http://example.test/", title: "Example" }] },
    downloads: [],
    control: { canOperate: true, controller: "agent", generation: 1, dialog: null, fileChooser: null },
    send: () => true, changeControl: noop, closeTab: async () => {}, closingTabId: null,
    answerFileChooser: noop, actionError: null, reconnect: () => {},
    deviceToolbar: false, setDeviceToolbar: () => {}, fillViewport: false, setFillViewport: () => {},
    deviceAspectRatio: null, setDeviceAspectRatio: () => {},
    annotationMode: "off", setAnnotationMode: () => {},
    annotationOrigin: { projectId: "project", sessionId: "session", tabId: "tab-1", pageUrl: "http://example.test/" },
    setAnnotationOrigin: () => {}, pendingAnnotations: [], addPendingAnnotation: () => {}, dismissPendingAnnotation: () => {},
    capture: { recording: false, recordingTabs: [], drafts: [], dismissDraft: () => {}, error: null, setError: () => {}, screenshot: () => {}, startRecording: () => {}, stopRecording: () => {}, recordPointer: () => {} },
    ...overrides,
  };
}

function App() {
  const [scenario, setScenario] = useState("zoom-editor");
  const [annotationMode, setAnnotationMode] = useState("element");
  const [canvasEl, setCanvasEl] = useState(null);
  window.setScenario = (next) => {
    setScenario(next);
    setAnnotationMode(next === "zoom-editor" ? "element" : "off");
  };
  window.setAnnotationMode = setAnnotationMode;
  window.fireZoom = (factor = 1.5) => window.dispatchEvent(new CustomEvent(BROWSER_ZOOM_EVENT, { detail: { factor } }));
  window.forceHitTest = () => {
    let style = document.getElementById("force-hit");
    if (!style) { style = document.createElement("style"); style.id = "force-hit"; document.head.appendChild(style); }
    style.textContent = "[data-browser-surface] *, [aria-label='Agent browser, floating'] *, [data-radix-popper-content-wrapper], [role=menu] { pointer-events: auto !important; opacity: 1 !important; }";
  };
  window.clearHitTest = () => document.getElementById("force-hit")?.remove();
  window.layerAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest("[data-agent-browser-cursor]")) return "cursor";
    if (el.closest('[role="status"]')?.textContent?.includes("%")) return "zoom";
    if (el.closest('[role="group"][aria-label="Annotation feedback"]')) return "annotation-editor";
    if (el.closest('[aria-label="Page dialog"]')) return "page-dialog";
    if (el.closest('[aria-label="Page file picker"]')) return "file-chooser";
    if (el.closest('[role="menu"]')) return "dropdown-menu";
    if (el.closest('[aria-label="Floating browser controls"], [aria-label="Drag window, or press for controls"]')) return "mini-chrome";
    if (el.closest('[aria-label="Agent browser, floating"]')) return "mini-player";
    if ((el.textContent || "").includes("You're driving")) return "driving-banner";
    if ((el.textContent || "").includes("No preview yet")) return "blank";
    return el.tagName.toLowerCase();
  };
  window.moveEditorUnderZoom = () => {
    const editor = document.querySelector('[aria-label="Annotation feedback"]');
    const zoom = [...document.querySelectorAll('[role="status"]')].find((n) => /%/.test(n.textContent || ""));
    const stage = document.querySelector("[data-browser-surface]");
    if (!editor || !zoom || !stage) return false;
    const stageBox = stage.getBoundingClientRect();
    const zoomBox = zoom.getBoundingClientRect();
    editor.style.left = zoomBox.left - stageBox.left + "px";
    editor.style.top = zoomBox.top - stageBox.top + "px";
    editor.style.bottom = "auto";
    return true;
  };

  const attachCanvas = useCallback((canvas) => {
    setCanvasEl(canvas);
    canvas.width = 800; canvas.height = 500;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#dde3dc"; ctx.fillRect(0, 0, 800, 500);
  }, []);
  const releaseCanvas = useCallback(() => setCanvasEl(null), []);

  const state = useMemo(() => {
    if (scenario === "zoom-editor") return base({ annotationMode, setAnnotationMode });
    if (scenario === "dialog-banners") return base({
      annotationMode: "off", setAnnotationMode,
      control: { canOperate: true, controller: "you", generation: 1, dialog: { type: "alert", message: "Page says hello", defaultValue: "" }, fileChooser: null },
    });
    if (scenario === "chooser-banners") return base({
      annotationMode: "off", setAnnotationMode,
      control: { canOperate: true, controller: "you", generation: 1, dialog: null, fileChooser: { id: "c1", multiple: false, accept: "" } },
    });
    if (scenario === "cursor-blank") return base({
      annotationMode: "off", setAnnotationMode,
      nav: { url: "about:blank", title: "", loading: false, canGoBack: false, canGoForward: false, error: null, fileNotShown: null, opened: false },
    });
    if (scenario === "mini-dropdown") return base({
      annotationMode: "off", setAnnotationMode,
      control: { canOperate: true, controller: "you", generation: 1, dialog: null, fileChooser: null },
    });
    return base({ annotationMode, setAnnotationMode });
  }, [scenario, annotationMode]);

  const frame = useMemo(() => ({
    attachCanvas, releaseCanvas,
    viewport: { width: 800, height: 500 }, hasFrame: true,
    pointer: scenario === "cursor-blank" || scenario === "mini-dropdown" ? { phase: "move", x: 400, y: 250, sequence: 1 } : null,
    probe: null, canvas: canvasEl,
  }), [attachCanvas, releaseCanvas, scenario, canvasEl]);

  const placement = useMemo(() => ({
    projectId: "project", place: scenario === "mini-dropdown" ? "float" : "dock",
    setPlace: () => {}, visible: true, setVisible: () => {},
  }), [scenario]);
  const mini = useMemo(() => ({ mini: { width: 360, position: { x: 40, y: 40 } }, setMini: () => {} }), []);
  const shell = useMemo(() => ({
    rightTab: "computer", selectTab: () => {}, openDialog: () => {}, toggleList: () => {}, registerListToggle: () => {},
  }), []);

  return (
    <ShellContext.Provider value={shell}>
      <BrowserPlacementContext.Provider value={placement}>
        <BrowserMiniPlayerContext.Provider value={mini}>
          <BrowserPreviewStateContext.Provider value={state}>
            <BrowserPreviewFrameContext.Provider value={frame}>
              <div id="shell-main" style={{ position: "relative", width: "100vw", height: "100vh" }}>
                {scenario !== "mini-dropdown" ? (
                  <div style={{ position: "relative", width: 800, height: 500, margin: 40 }}>
                    <BrowserSurface mode="dock" controlBanner className="h-full w-full" />
                  </div>
                ) : (
                  <>
                    <BrowserMiniPlayer dock="right" />
                    <div style={{ position: "fixed", top: 8, left: 8 }}>
                      <DropdownMenu defaultOpen>
                        <DropdownMenuTrigger className="rounded border bg-surface px-2 py-1 text-xs">Open menu</DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-[12rem]">
                          <DropdownMenuItem>Above player</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </>
                )}
              </div>
            </BrowserPreviewFrameContext.Provider>
          </BrowserPreviewStateContext.Provider>
        </BrowserMiniPlayerContext.Provider>
      </BrowserPlacementContext.Provider>
    </ShellContext.Provider>
  );
}
createRoot(document.getElementById("root")).render(<App />);
`,
    );

    const server = await createServer({
      configFile: false,
      root,
      cacheDir: path.join(root, ".vite-cache"),
      logLevel: "silent",
      plugins: [react(), tailwindcss()],
      resolve: {
        alias: [
          { find: "@/lib/ade/store", replacement: path.join(root, "store.js") },
          { find: "@", replacement: source },
        ],
        dedupe: ["react", "react-dom"],
      },
      server: {
        host: "127.0.0.1",
        port: 0,
        fs: { allow: [source, root, path.resolve("node_modules")] },
      },
    });
    await server.listen();
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox"],
    });
    t.after(async () => {
      await browser.close();
      await server.close();
      await rm(root, { recursive: true, force: true });
    });

    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    page.setDefaultTimeout(15_000);
    await page.goto(server.resolvedUrls.local[0], { timeout: 60_000 });
    await page.locator("[data-browser-surface]").waitFor();

    await t.test("zoom notice stays above the annotation editor", async () => {
      await page.evaluate(() => window.setScenario("zoom-editor"));
      await page.getByRole("button", { name: "Region" }).click();
      const surface = page.locator("[data-browser-surface]");
      const box = await surface.boundingBox();
      await page.mouse.move(box.x + 200, box.y + 200);
      await page.mouse.down();
      await page.mouse.move(box.x + 320, box.y + 280);
      await page.mouse.up();
      await page.getByRole("group", { name: "Annotation feedback" }).waitFor();
      await page.evaluate(() => window.fireZoom(1.5));
      await page.getByRole("status").filter({ hasText: "%" }).waitFor();
      assert.equal(await page.evaluate(() => window.moveEditorUnderZoom()), true);
      await page.evaluate(() => window.forceHitTest());
      const zoomLayer = await page.evaluate(() => {
        const zoom = [...document.querySelectorAll('[role="status"]')].find((n) =>
          /%/.test(n.textContent || ""),
        );
        const r = zoom.getBoundingClientRect();
        return window.layerAt(r.left + r.width / 2, r.top + r.height / 2);
      });
      assert.equal(zoomLayer, "zoom");
      await page.evaluate(() => window.clearHitTest());
    });

    await t.test("page dialog stays above the driving banner", async () => {
      await page.evaluate(() => window.setScenario("dialog-banners"));
      await page.getByLabel("Page dialog").waitFor();
      await page.evaluate(() => window.forceHitTest());
      const dialogLayer = await page.evaluate(() => {
        const dialog = document.querySelector('[aria-label="Page dialog"]');
        const stage = document.querySelector("[data-browser-surface]");
        const banner = [...document.querySelectorAll("div")].find(
          (n) =>
            n.childElementCount <= 3 &&
            (n.textContent || "").includes("You're driving") &&
            n.getBoundingClientRect().height < 80,
        );
        const stageBox = stage.getBoundingClientRect();
        const b = banner.getBoundingClientRect();
        dialog.style.position = "absolute";
        dialog.style.top = `${b.top - stageBox.top}px`;
        dialog.style.left = `${b.left - stageBox.left}px`;
        dialog.style.transform = "none";
        const d = dialog.getBoundingClientRect();
        const x = (Math.max(b.left, d.left) + Math.min(b.right, d.right)) / 2;
        const y = (Math.max(b.top, d.top) + Math.min(b.bottom, d.bottom)) / 2;
        return window.layerAt(x, y);
      });
      assert.equal(dialogLayer, "page-dialog");
      await page.evaluate(() => window.clearHitTest());
    });

    await t.test("file chooser stays above the driving banner", async () => {
      await page.evaluate(() => window.setScenario("chooser-banners"));
      await page.getByLabel("Page file picker").waitFor();
      await page.evaluate(() => window.forceHitTest());
      const chooserLayer = await page.evaluate(() => {
        const chooser = document.querySelector('[aria-label="Page file picker"]');
        const stage = document.querySelector("[data-browser-surface]");
        const banner = [...document.querySelectorAll("div")].find(
          (n) =>
            n.childElementCount <= 3 &&
            (n.textContent || "").includes("You're driving") &&
            n.getBoundingClientRect().height < 80,
        );
        const stageBox = stage.getBoundingClientRect();
        const b = banner.getBoundingClientRect();
        chooser.style.position = "absolute";
        chooser.style.top = `${b.top - stageBox.top}px`;
        chooser.style.left = `${b.left - stageBox.left}px`;
        chooser.style.transform = "none";
        const d = chooser.getBoundingClientRect();
        const x = (Math.max(b.left, d.left) + Math.min(b.right, d.right)) / 2;
        const y = (Math.max(b.top, d.top) + Math.min(b.bottom, d.bottom)) / 2;
        return window.layerAt(x, y);
      });
      assert.equal(chooserLayer, "file-chooser");
      await page.evaluate(() => window.clearHitTest());
    });

    await t.test("agent cursor stays above the blank-page overlay", async () => {
      await page.evaluate(() => window.setScenario("cursor-blank"));
      await page.locator("[data-agent-browser-cursor]").waitFor();
      await page.getByText("No preview yet").waitFor();
      await page.evaluate(() => window.forceHitTest());
      const cursorLayer = await page.evaluate(() => {
        const cursor = document.querySelector("[data-agent-browser-cursor]");
        const r = cursor.getBoundingClientRect();
        return window.layerAt(r.left + 8, r.top + 8);
      });
      assert.equal(cursorLayer, "cursor");
      await page.evaluate(() => window.clearHitTest());
    });

    await t.test("open dropdown stays above the floating mini player", async () => {
      await page.evaluate(() => window.setScenario("mini-dropdown"));
      await page.getByLabel("Agent browser, floating").waitFor();
      await page.getByRole("menu").waitFor();
      await page.evaluate(() => {
        const menu = document.querySelector("[role=menu]");
        const player = document.querySelector('[aria-label="Agent browser, floating"]');
        const p = player.getBoundingClientRect();
        const wrap = menu.closest("[data-radix-popper-content-wrapper]") || menu.parentElement;
        wrap.style.transform = "none";
        wrap.style.position = "fixed";
        wrap.style.left = `${p.left + 40}px`;
        wrap.style.top = `${p.top + 40}px`;
        wrap.style.zIndex = getComputedStyle(menu).zIndex;
      });
      await page.evaluate(() => window.forceHitTest());
      const menuLayer = await page.evaluate(() => {
        const menu = document.querySelector("[role=menu]");
        const r = menu.getBoundingClientRect();
        return window.layerAt(r.left + 20, r.top + 12);
      });
      assert.equal(menuLayer, "dropdown-menu");
    });
  },
);
