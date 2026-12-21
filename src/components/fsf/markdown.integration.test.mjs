import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

// Regression: agent replies rendered with plain CommonMark, so GFM tables
// showed up as a paragraph of literal pipes.
test("agent messages and Markdown documents render GitHub-flavored Markdown", async (t) => {
  // A private cache: the shared node_modules/.vite is also used by running dev servers, and
  // waiting on their dependency optimizer hung this test for 18 minutes in full runs.
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "fsf-markdown-vite-"));
  const server = await createServer({
    configFile: false,
    cacheDir,
    logLevel: "silent",
    plugins: [react()],
    resolve: { alias: { "@": path.resolve("src") } },
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  });
  // One hook: the server must close before its cache folder is removed, or rm fails with ENOTEMPTY,
  // the close never runs, and the test hangs.
  t.after(async () => {
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  });
  const { SessionMessage } = await server.ssrLoadModule("/src/components/fsf/SessionMessage.tsx");
  const { MarkdownDocument } = await server.ssrLoadModule(
    "/src/components/fsf/files/MarkdownDocument.tsx",
  );

  const text = [
    "**How it compares:**",
    "",
    "| | InsForge | Supabase |",
    "|---|---|---|",
    "| DB | Postgres | Postgres |",
    "",
    "- [x] done",
    "- [ ] todo",
    "",
    "~~old~~ and https://example.com",
  ].join("\n");

  for (const html of [
    renderToStaticMarkup(
      createElement(SessionMessage, {
        message: { id: "m1", role: "agent", text, at: 0 },
        agentName: "Pi",
      }),
    ),
    renderToStaticMarkup(createElement(MarkdownDocument, { content: text })),
  ]) {
    assert.match(html, /<table>/);
    assert.match(html, /<th>InsForge<\/th>/);
    assert.match(html, /<td>Postgres<\/td>/);
    assert.doesNotMatch(html, /\|---\|/);
    assert.match(html, /class="contains-task-list"/);
    assert.match(html, /<input type="checkbox" disabled="" checked=""\/>/);
    assert.match(html, /<del>old<\/del>/);
    assert.match(html, /<a href="https:\/\/example.com">/);
  }
});
