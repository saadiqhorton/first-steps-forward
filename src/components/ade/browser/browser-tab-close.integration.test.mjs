import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { createControlRegistry } from "../../../local/browser-control.mjs";
import { browserScope } from "../../../local/browser-scope.mjs";
import { createBrowserStreamServer } from "../../../local/browser-stream-server.mjs";

const executablePath = process.env.ADE_TEST_CHROMIUM || "/usr/bin/chromium";

/** Three tabs; `failClose` makes the next close fail the way a vanished page does. */
function fakeSession() {
  const listeners = new Map();
  const closed = [];
  const resized = [];
  let open = ["One", "Two", "Three"].map((title, index) => ({
    id: `tab-${index + 1}`,
    url: `http://example.test/${title}`,
    title,
  }));
  const tabs = () => ({ activeId: open[0]?.id ?? null, tabs: open });
  return {
    closed,
    resized,
    failClose: false,
    nav: () => ({
      url: open[0]?.url ?? "about:blank",
      title: open[0]?.title ?? "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      fileNotShown: null,
      opened: false,
    }),
    tabs,
    downloads: () => [],
    viewport: () => ({ width: 1280, height: 800 }),
    fileChooser: () => null,
    pendingDialog: () => null,
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => listeners.get(event).delete(cb);
    },
    startScreencast: async () => async () => {},
    releaseInput: () => {},
    input: async () => {},
    async resize(width, height) {
      resized.push([width, height]);
    },
    async closeTab(id) {
      if (this.failClose) {
        this.failClose = false;
        throw new Error("The tab could not be closed.");
      }
      closed.push(id);
      open = open.filter((tab) => tab.id !== id);
      for (const cb of listeners.get("tabs") ?? []) cb(tabs());
    },
  };
}

test(
  "a browser tab closes while the agent drives, and the agent keeps the browser",
  { skip: !existsSync(executablePath), timeout: 90_000 },
  async (t) => {
    const session = fakeSession();
    const controls = createControlRegistry();
    const scope = browserScope("project", "session");
    const control = controls.for(scope);
    const owners = [];
    control.subscribe(({ owner }) => owners.push(owner === null ? "agent" : "viewer"));
    const stream = createBrowserStreamServer({
      hub: { existing: async () => session },
      controls,
      originAllowed: () => true,
    });
    const http = createHttpServer((_req, res) => res.writeHead(404).end());
    http.on("upgrade", (req, socket, head) => {
      if (!stream.handleUpgrade(req, socket, head)) socket.destroy();
    });
    await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));

    const root = await mkdtemp(path.join(os.tmpdir(), "ade-tab-close-ui-"));
    const source = path.resolve("src");
    await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
    await writeFile(
      path.join(root, "store.js"),
      'export const useAde = () => ({ steer: async () => {}, state: { sessions: [], processes: [] } }); export const useAdeState = (selector) => selector({ agents: [], sessions: [], processes: [] }); export const uploadAttachment = async () => ({ id: "attachment" }); export const uploadBrowserRecording = uploadAttachment;',
    );
    await writeFile(
      path.join(root, "agent.jsx"),
      'export const AgentPicker = () => null; export const agentChipLabel = () => ({title:"Agent",subtitle:"Model"});',
    );
    await writeFile(path.join(root, "notice.js"), "export const warnUser = async () => {};");
    await writeFile(
      path.join(root, "index.html"),
      '<div id="root"></div><script type="module" src="/fixture.jsx"></script>',
    );
    await writeFile(
      path.join(root, "fixture.jsx"),
      `
      import React, {useRef} from "react";
      import {createRoot} from "react-dom/client";
      import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
      import {BrowserPreviewProvider} from "@/components/ade/browser/BrowserPreviewProvider";
      import {BrowserChromeRow} from "@/components/ade/browser/BrowserChromeRow";
      import {BrowserSurface} from "@/components/ade/browser/BrowserSurface";
      function Dock() {
        const frameRef = useRef(null);
        return <div ref={frameRef}><BrowserChromeRow frameRef={frameRef} sessionId="session" /><div style={{position:"relative",width:800,height:400}}><BrowserSurface mode="dock" controlBanner /></div></div>;
      }
      createRoot(document.getElementById("root")).render(<QueryClientProvider client={new QueryClient()}><BrowserPreviewProvider projectId="project" sessionId="session"><Dock /></BrowserPreviewProvider></QueryClientProvider>);
      `,
    );
    const server = await createServer({
      configFile: false,
      root,
      cacheDir: path.join(root, ".vite-cache"),
      logLevel: "silent",
      plugins: [react()],
      resolve: {
        alias: [
          { find: "@/lib/ade/store", replacement: path.join(root, "store.js") },
          { find: "@/components/ade/AgentPicker", replacement: path.join(root, "agent.jsx") },
          { find: "@/lib/ade/userNotices", replacement: path.join(root, "notice.js") },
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
      await stream.close();
      http.closeAllConnections();
      await new Promise((resolve) => http.close(resolve));
      await rm(root, { recursive: true, force: true });
    });
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => console.error("Fixture page error:", error));
    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/computer/control")) {
        const { action, viewer } = route.request().postDataJSON();
        const state = action === "take" ? control.take(viewer) : control.release(viewer);
        return route.fulfill({ json: state });
      }
      if (url.pathname === "/api/projects/project/browser")
        return route.fulfill({
          json: {
            available: true,
            streamUrl: `ws://127.0.0.1:${http.address().port}${stream.url("project", "session")}`,
            control: control.state(),
          },
        });
      return route.fulfill({ status: 404, json: { error: "Not in this fixture." } });
    });
    // Cold Vite compiles of the fixture outlast the 5s interaction budget.
    await page.goto(server.resolvedUrls.local[0], { timeout: 30_000 });
    const tab = (name) => page.getByRole("tab", { name, exact: true });
    const close = (name) => page.getByRole("button", { name: `Close ${name}`, exact: true });
    await tab("One").waitFor({ timeout: 30_000 });
    const handedBack = async (label) => {
      const deadline = Date.now() + 5000;
      while (control.state().owner !== null || owners.at(-1) !== "agent") {
        if (Date.now() > deadline) assert.fail(`control was not handed back: ${label}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };

    // The agent is driving. A close waits for the agent's running work rather than being dropped.
    let finishWork;
    const work = control.agent(() => new Promise((resolve) => (finishWork = resolve)));
    await close("Two").click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(session.closed, []);
    assert.equal(await close("One").isDisabled(), true, "one close runs at a time");
    assert.equal(await page.getByText("You're driving").count(), 0);
    finishWork();
    await work;
    await tab("Two").waitFor({ state: "detached" });
    await handedBack("after a close");
    assert.deepEqual(owners, ["viewer", "agent"]);
    assert.deepEqual(session.closed, ["tab-2"]);
    assert.deepEqual(session.resized, [], "the agent's page keeps its size");
    assert.equal(await control.agent(async () => "agent works"), "agent works");

    // A failed close still returns the browser to the agent.
    session.failClose = true;
    await close("One").click();
    await page.getByText("The tab could not be closed.").waitFor();
    await handedBack("after a failed close");
    await close("One").click();
    await tab("One").waitFor({ state: "detached" });
    await handedBack("after a retry");

    // Someone who is driving keeps control after closing a tab.
    await page.getByRole("button", { name: "Take over", exact: true }).click({ force: true });
    await page.getByText("You're driving").waitFor();
    await close("Three").click();
    await tab("Three").waitFor({ state: "detached" });
    assert.notEqual(control.state().owner, null);
  },
);
