import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "playwright-core";
import { artifactsDir, ensureTestTmp } from "../../../scripts/run-tests.mjs";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { formatSessionLogs } from "../../lib/ade/formatLogs.mjs";
import { groupActivityTurns } from "../../lib/ade/activityTurns.mjs";

const executablePath =
  process.env.ADE_TEST_CHROMIUM ||
  ["/usr/bin/chromium", "/usr/local/bin/google-chrome", "/usr/bin/google-chrome-stable"].find(
    (file) => existsSync(file),
  );
const modulesRoot = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve("react/package.json")),
  "..",
);
const ARTIFACTS = artifactsDir();

const MANIFEST = "Context manifest: 4 candidate files, tools: read, bash";
const SCENARIOS = [
  {
    id: "pi-read-no-secrets",
    title: "Pi read result is a line count",
    expect: /1 line/,
    forbid: /PASSWORD/,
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
    title: "Codex finished reasoning is Thinking",
    expect: /Thinking/,
    lines: [
      MANIFEST,
      JSON.stringify({ type: "thread.started" }),
      JSON.stringify({
        type: "item.completed",
        item: { id: "item_0", type: "reasoning", text: "Looking for the logout code" },
      }),
    ],
  },
  {
    id: "stop-clears-thinking",
    title: "Stop does not leave Thinking",
    expect: /Stopped/,
    forbid: /^Thinking$/,
    lines: [
      MANIFEST,
      JSON.stringify({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", delta: "hmm" },
      }),
      "Stopped by user. Existing worktree changes are kept.",
    ],
  },
  {
    id: "opencode-failed-reason",
    title: "OpenCode failed command keeps the error",
    expect: /missing\.txt/,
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
    title: "Codex plan and web search are labeled",
    expect: /Updated its plan|Looked something up|ade traces/,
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

test("Activity pane renders the top agent-trace fixes", { skip: !executablePath }, async (t) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  const root = await mkdtemp(path.join(ensureTestTmp(), "tr-"));
  const source = path.resolve("src");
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
  t.after(async () => {
    await browser.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 560, height: 700 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((value) => {
    window.__initial = value;
  }, SCENARIOS[0].lines);
  await page.goto(server.resolvedUrls.local[0]);

  for (const scenario of SCENARIOS) {
    const [turn] = groupActivityTurns(formatSessionLogs(scenario.lines));
    assert.ok(turn, scenario.id);
    await page.evaluate((lines) => window.__setLines(lines), scenario.lines);
    await page.waitForTimeout(80);
    const text = await page.locator("#activity").innerText();
    const status = await page.locator("#status").innerText();
    const combined = `${status}\n${text}`;
    assert.match(combined, scenario.expect, `${scenario.id} missing ${scenario.expect}`);
    if (scenario.forbid) assert.doesNotMatch(combined, scenario.forbid, scenario.id);
    await page.screenshot({
      path: path.join(ARTIFACTS, `agent-traces-${scenario.id}.png`),
      fullPage: true,
    });
  }
  assert.deepEqual(errors, []);
});
