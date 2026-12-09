#!/usr/bin/env node
// Drive the Activity pane (and, when a build exists, a throwaway ADE on PORT=0)
// for the top agent-trace findings. Isolated HOME. Never binds 3100.
import { existsSync, mkdirSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const executablePath =
  process.env.ADE_TEST_CHROMIUM ||
  ["/usr/bin/chromium", "/usr/local/bin/google-chrome", "/usr/bin/google-chrome-stable"].find(
    (file) => existsSync(file),
  );
if (!executablePath) {
  console.error("playwright-traces: no Chromium/Chrome (set ADE_TEST_CHROMIUM)");
  process.exit(1);
}

const ARTIFACTS = process.env.ADE_TRACE_ARTIFACTS || "/opt/cursor/artifacts";
mkdirSync(ARTIFACTS, { recursive: true });
const home = await mkdtemp(path.join(os.tmpdir(), "ade-playwright-traces-"));
process.env.HOME = home;
process.env.USERPROFILE = home;

const modulesRoot = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve("react/package.json")),
  "..",
);
const MANIFEST = "Context manifest: 4 candidate files, tools: read, bash";
const scenarios = [
  {
    id: "pi-read-no-secrets",
    lines: [
      MANIFEST,
      JSON.stringify({
        type: "tool_execution_start",
        toolCallId: "r1",
        toolName: "read",
        args: { path: "secret.ts" },
      }),
      JSON.stringify({
        type: "tool_execution_end",
        toolCallId: "r1",
        toolName: "read",
        result: { content: [{ type: "text", text: "export const secret = 'PASSWORD';\n" }] },
        isError: false,
      }),
    ],
  },
  {
    id: "codex-thinking",
    lines: [
      MANIFEST,
      JSON.stringify({ type: "thread.started" }),
      JSON.stringify({
        type: "item.completed",
        item: { id: "item_0", type: "reasoning", text: "Looking" },
      }),
    ],
  },
  {
    id: "stop-clears-thinking",
    lines: [
      MANIFEST,
      JSON.stringify({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta" },
      }),
      "Stopped by user. Existing worktree changes are kept.",
    ],
  },
  {
    id: "opencode-failed-reason",
    lines: [
      MANIFEST,
      JSON.stringify({
        type: "tool_use",
        part: {
          callID: "c",
          tool: "bash",
          state: {
            status: "error",
            input: { command: "cat missing.txt" },
            error: "cat: missing.txt: No such file or directory",
          },
        },
      }),
    ],
  },
  {
    id: "codex-plan-websearch",
    lines: [
      MANIFEST,
      JSON.stringify({
        type: "item.completed",
        item: { id: "p", type: "plan", text: "Run the checks" },
      }),
      JSON.stringify({
        type: "item.completed",
        item: { id: "w", type: "web_search", query: "ade traces", status: "completed" },
      }),
    ],
  },
];

const root = await mkdtemp(path.join(os.tmpdir(), "ade-playwright-ui-"));
const source = path.join(repo, "src");
await symlink(modulesRoot, path.join(root, "node_modules"));
await writeFile(
  path.join(root, "index.html"),
  '<div id="root"></div><script type="module" src="/fixture.jsx"></script>',
);
await writeFile(
  path.join(root, "fixture.jsx"),
  `
import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {ActivityLogs} from "@/components/ade/ActivityLogs";
import {currentActivity} from "@/lib/ade/formatLogs.mjs";
import "@/styles.css";
function App() {
  const [lines, setLines] = useState(() => window.__initial);
  window.__setLines = setLines;
  return (
    <div style={{width: 520, height: 640, padding: 16}}>
      <p id="status">{currentActivity(lines)}</p>
      <div id="activity" className="min-h-0 flex-1 overflow-y-auto" style={{height: 560}}>
        <ActivityLogs lines={lines} live={false} />
      </div>
    </div>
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
  plugins: [react(), (await import("@tailwindcss/vite")).default()],
  resolve: { alias: [{ find: "@", replacement: source }], dedupe: ["react", "react-dom"] },
  server: { host: "127.0.0.1", port: 0, fs: { allow: [source, root, modulesRoot] } },
});
await server.listen();
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 560, height: 700 } });
await page.addInitScript((value) => {
  window.__initial = value;
}, scenarios[0].lines);
await page.goto(server.resolvedUrls.local[0]);
for (const scenario of scenarios) {
  await page.evaluate((lines) => window.__setLines(lines), scenario.lines);
  await page.waitForTimeout(100);
  await page.screenshot({
    path: path.join(ARTIFACTS, `agent-traces-${scenario.id}.png`),
    fullPage: true,
  });
}

const built = path.join(repo, ".output", "public");
if (existsSync(built)) {
  const { startAdeServer } = await import("../src/local/server.mjs");
  const ade = await startAdeServer({ host: "127.0.0.1", port: 0, staticDir: built });
  const { port } = ade.address();
  const adePage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await adePage.goto(`http://127.0.0.1:${port}/`);
  await adePage.screenshot({ path: path.join(ARTIFACTS, "agent-traces-ade-home.png") });
  ade.close();
} else {
  // Throwaway listener so the script still proves PORT=0 isolation when there is no UI build.
  const spare = createHttpServer((_req, res) => res.end("ok"));
  await new Promise((resolve) => spare.listen(0, "127.0.0.1", resolve));
  spare.close();
}

await browser.close();
await server.close();
await rm(root, { recursive: true, force: true });
await rm(home, { recursive: true, force: true });
console.log(`playwright-traces: screenshots in ${ARTIFACTS}`);
