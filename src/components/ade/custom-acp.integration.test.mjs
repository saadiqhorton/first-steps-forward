import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { artifactsDir } from "../../../scripts/run-tests.mjs";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const executablePath =
  process.env.ADE_TEST_CHROMIUM ||
  ["/usr/bin/chromium", "/usr/local/bin/google-chrome", "/usr/bin/google-chrome-stable"].find(
    (bin) => existsSync(bin),
  ) ||
  "/usr/bin/chromium";
const screenshotDir = process.env.ADE_CUSTOM_ACP_SCREENSHOT_DIR || artifactsDir();

const SAVED = {
  id: "custom-deepseek",
  name: "DeepSeek Harness",
  command: "/usr/bin/node",
  args: ["--profile", "acp"],
  env: [{ name: "TOKEN", set: true }],
  createdAt: 1,
  updatedAt: 1,
};

const AGENT = {
  id: "custom-deepseek",
  name: "DeepSeek Harness",
  short: "DeepSeek Harness",
  tools: "ACP",
  installed: true,
  signedIn: true,
  authMethod: "The agent's own sign-in",
  authNote: "",
  signIn: { note: "" },
  carriesConversation: true,
  installHint: "",
  custom: true,
  installMethod: "other",
};

function mockService({
  list = "ready",
  agents = [],
  runtime = [],
  post = "ok",
  postDelayMs = 0,
  deleteMode = "ok",
  picker = false,
  saved = null,
}) {
  window.__theme = "light";
  window.__runtime = runtime;
  window.__picker = picker;
  window.__saved = saved;
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const method = (init.method ?? "GET").toUpperCase();
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname === "/api/custom-acp" && method === "GET") {
      if (list === "loading") return new Promise(() => {});
      if (list === "error")
        return json({ error: "The local service did not return the saved ACP commands." }, 500);
      return json({ agents });
    }
    if (url.pathname === "/api/custom-acp" && (method === "POST" || method === "PATCH")) {
      if (post === "hang" || postDelayMs < 0) return new Promise(() => {});
      if (postDelayMs) await new Promise((resolve) => setTimeout(resolve, postDelayMs));
      if (post === "missing-binary")
        return json({ error: '"dsh" is not on PATH.', code: "missing-binary" }, 400);
      if (post === "timeout")
        return json(
          {
            error: "DeepSeek Harness did not complete the ACP handshake within 15 seconds.",
            code: "timeout",
          },
          400,
        );
      if (post === "protocol")
        return json(
          {
            error: "DeepSeek Harness speaks ACP protocol version 99; ADE supports version 1.",
            code: "protocol",
          },
          400,
        );
      return json(
        { agent: { ...(window.__saved ?? {}), name: "DeepSeek Harness" } },
        method === "POST" ? 201 : 200,
      );
    }
    if (method === "DELETE") {
      if (deleteMode === "hang") return new Promise(() => {});
      if (deleteMode === "fail") return json({ error: "Could not remove this harness." }, 500);
      return json({ ok: true });
    }
    if (url.pathname === "/api/agents/check-updates") return json({ failed: [] });
    return json({ error: `Unexpected ${method} ${url.pathname}` }, 404);
  };
}

async function startFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ade-custom-acp-ui-"));
  const source = path.resolve("src");
  await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
  await mkdir(path.join(root, "public"));
  const write = (name, text) => writeFile(path.join(root, name), text);
  await write(
    "store.js",
    `const state = {
       agents: [
         {id:'codex',name:'OpenAI Codex',short:'Codex',installed:true,signedIn:true,authMethod:'Account',authNote:'Signed in',signIn:{note:''},carriesConversation:true,installHint:'',version:'1.0.0'},
         ...(window.__runtime || []),
       ],
     };
     export const useAdeState = (select) => select(state);
     export const useAde = () => ({ setDefaultAgent: () => {}, signIn: async () => ({}), refresh: async () => {}, refreshAgents: async () => {}, harnessCommand: () => [], startHarness: async () => {} });
     export const useActiveProject = () => ({ id: 'p1', name: 'demo', defaultAgent: 'codex' });
     export const agentModels = async () => ({ available: false, reason: 'cli-failed', hint: 'Custom ACP uses the model the process advertises.' });
     export const optionCapabilities = async () => ({ efforts: [], speeds: [], permissions: ['build','plan'], permissionLabels: { build: 'Build', plan: 'Plan' }, permissionNotes: { build: 'Build', plan: 'Plan' } });
     export const harnessJob = async () => ({ status: 'idle' });`,
  );
  await write(
    "dialogs.jsx",
    `import React from "react";
     export const HarnessDialog = () => null;
     export const SignInDialog = () => null;`,
  );
  await write(
    "index.html",
    '<div id="root" style="min-height:100vh;background:var(--background);color:var(--foreground)"></div><script type="module" src="/fixture.jsx"></script>',
  );
  await write(
    "fixture.jsx",
    `
    import React, {useState} from "react";
    import {createRoot} from "react-dom/client";
    import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
    import {AgentsPanel} from "@/components/ade/AgentsPanel";
    import {AgentPicker} from "@/components/ade/AgentPicker";
    import "@/styles.css";
    document.documentElement.dataset.theme = "light";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function App() {
      const [selection, setSelection] = useState({ agentId: "codex", model: "", effort: "", speed: "", permission: "build" });
      return window.__picker ? (
        <div className="p-6">
          <AgentPicker value={selection} onChange={setSelection} onClose={() => {}} />
        </div>
      ) : (
        <div className="mx-auto max-w-3xl bg-paper">
          <AgentsPanel />
        </div>
      );
    }
    createRoot(document.getElementById("root")).render(
      <QueryClientProvider client={client}><App /></QueryClientProvider>,
    );
  `,
  );
  const server = await createServer({
    configFile: false,
    root,
    publicDir: path.resolve("public"),
    cacheDir: path.join(root, ".vite-cache"),
    logLevel: "silent",
    plugins: [react(), (await import("@tailwindcss/vite")).default()],
    resolve: {
      alias: [
        { find: "@/lib/ade/store", replacement: path.join(root, "store.js") },
        { find: "@/components/ade/HarnessDialog", replacement: path.join(root, "dialogs.jsx") },
        { find: "@/components/ade/SignInDialog", replacement: path.join(root, "dialogs.jsx") },
        { find: "@", replacement: source },
      ],
      dedupe: ["react", "react-dom"],
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      fs: { allow: [source, root, path.resolve("node_modules"), path.resolve("public")] },
    },
  });
  await server.listen();
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
  t.after(async () => {
    await browser.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  const open = async (cfg, extra = {}) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", (error) => console.error("Custom ACP browser error:", error));
    await page.addInitScript(mockService, {
      ...cfg,
      picker: extra.picker === true,
      saved: SAVED,
    });
    await page.goto(server.resolvedUrls.local[0]);
    return page;
  };
  return { open };
}

async function shot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({
    path: path.join(screenshotDir, `custom-acp-${name}.png`),
    animations: "disabled",
  });
}

test(
  "custom ACP settings render list, dialog, and picker states",
  { skip: !existsSync(executablePath), timeout: 60_000 },
  async (t) => {
    const { open } = await startFixture(t);

    const empty = await open({ list: "empty", agents: [], runtime: [] });
    await empty.getByText("No custom ACP harnesses yet").waitFor();
    assert.equal(await empty.locator("[data-custom-acp-list=empty]").count(), 1);
    await shot(empty, "list-empty");

    const loading = await open({ list: "loading", agents: [], runtime: [] });
    await loading.getByText("Reading saved harnesses").waitFor();
    assert.equal(await loading.locator("[data-state=loading]").count(), 1);
    await shot(loading, "list-loading");

    const errored = await open({ list: "error", agents: [], runtime: [] });
    await errored.getByText("Could not load custom harnesses").waitFor();
    assert.equal(await errored.locator("[data-state=error]").count(), 1);
    await shot(errored, "list-error");

    const ready = await open({
      list: "ready",
      agents: [SAVED],
      runtime: [AGENT],
    });
    await ready.getByText("DeepSeek Harness").waitFor();
    await ready.getByText("TOKEN is set and hidden").waitFor();
    await ready.locator("[data-harness=custom-deepseek]").getByText("Ready").waitFor();
    assert.equal(await ready.locator("[data-custom-acp-list=ready]").count(), 1);
    await shot(ready, "list-populated");

    await ready.getByRole("button", { name: "Remove DeepSeek Harness" }).click();
    await ready.getByText("Remove DeepSeek Harness?").waitFor();
    assert.equal(await ready.locator("[data-state=confirming]").count(), 1);
    await shot(ready, "delete-confirm");

    const add = await open({ list: "empty", agents: [], runtime: [], post: "hang" });
    await add.getByRole("button", { name: "Add ACP harness" }).click();
    const dialog = add.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Add ACP harness" }).waitFor();
    await shot(add, "dialog-add");
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("DeepSeek Harness");
    await dialog.getByRole("textbox", { name: "Command", exact: true }).fill("/usr/bin/node");
    await dialog.getByRole("textbox", { name: "Argument 1", exact: true }).fill("--profile");
    await dialog.getByRole("textbox", { name: "Argument 2", exact: true }).fill("acp");
    await dialog.getByRole("textbox", { name: "Install command 1", exact: true }).fill("uv");
    await dialog.getByRole("textbox", { name: "Install command 2", exact: true }).fill("tool");
    await dialog.getByRole("textbox", { name: "Install command 3", exact: true }).fill("install");
    await dialog.getByRole("textbox", { name: "Install command 4", exact: true }).fill("dsh");
    await dialog.getByRole("textbox", { name: "Update command 1", exact: true }).fill("uv");
    await dialog.getByRole("textbox", { name: "Update command 2", exact: true }).fill("tool");
    await dialog.getByRole("textbox", { name: "Update command 3", exact: true }).fill("upgrade");
    await dialog.getByRole("textbox", { name: "Update command 4", exact: true }).fill("dsh");
    await shot(add, "dialog-install-update-argv");
    await dialog.getByLabel("variable name").fill("TOKEN");
    await dialog.getByLabel("TOKEN value").fill("secret-should-not-appear");
    assert.equal(await dialog.getByLabel("TOKEN value").getAttribute("type"), "password");
    assert.equal(await dialog.locator("text=secret-should-not-appear").count(), 0);
    await shot(add, "dialog-argv-env");
    await dialog.getByRole("button", { name: "Add harness" }).click();
    await dialog.getByRole("heading", { name: "Checking the handshake" }).waitFor();
    assert.ok((await dialog.locator("form[data-state=validating]").count()) >= 1);
    await shot(add, "validating");

    async function failState(code, heading) {
      const page = await open({ list: "empty", agents: [], runtime: [], post: code });
      await page.getByRole("button", { name: "Add ACP harness" }).click();
      const box = page.getByRole("dialog");
      await box.getByRole("textbox", { name: "Name", exact: true }).fill("DeepSeek Harness");
      await box.getByRole("textbox", { name: "Command", exact: true }).fill("dsh");
      await box.getByRole("button", { name: "Add harness" }).click();
      await box.getByRole("alert").waitFor();
      assert.equal(await box.locator("form[data-failure]").getAttribute("data-failure"), code);
      await box.getByText(heading).waitFor();
      await shot(page, `fail-${code}`);
      await page.close();
    }
    await failState("missing-binary", "Command not found");
    await failState("timeout", "Handshake timed out");
    await failState("protocol", "This agent speaks a different ACP version");

    const saved = await open({ list: "empty", agents: [], runtime: [], post: "ok" });
    await saved.getByRole("button", { name: "Add ACP harness" }).click();
    const savedDialog = saved.getByRole("dialog");
    await savedDialog.getByRole("textbox", { name: "Name", exact: true }).fill("DeepSeek Harness");
    await savedDialog.getByRole("textbox", { name: "Command", exact: true }).fill("/usr/bin/node");
    await savedDialog.getByRole("button", { name: "Add harness" }).click();
    await savedDialog.getByRole("heading", { name: "Harness saved" }).waitFor();
    await savedDialog.getByText("DeepSeek Harness is in the picker").waitFor();
    await shot(saved, "saved");

    const edit = await open({ list: "ready", agents: [SAVED], runtime: [AGENT], post: "hang" });
    await edit.getByRole("button", { name: "Edit DeepSeek Harness" }).click();
    const editDialog = edit.getByRole("dialog");
    await editDialog.getByRole("heading", { name: "Edit DeepSeek Harness" }).waitFor();
    await editDialog.getByText("Saved").waitFor();
    assert.equal(await editDialog.getByLabel("TOKEN value").inputValue(), "");
    await shot(edit, "dialog-edit-hidden-env");

    const pickerReady = await open(
      { list: "ready", agents: [SAVED], runtime: [AGENT] },
      { picker: true },
    );
    await pickerReady.getByRole("dialog", { name: "Agent picker" }).waitFor();
    const readyRow = pickerReady.locator('[data-agent-kind="custom"]');
    await readyRow.getByText("DeepSeek Harness").waitFor();
    await readyRow.getByText("Custom ACP").waitFor();
    assert.equal(await readyRow.getAttribute("data-agent-runtime"), "ready");
    await shot(pickerReady, "picker-ready");

    const pickerMissing = await open(
      {
        list: "ready",
        agents: [SAVED],
        runtime: [{ ...AGENT, installed: false, installMethod: "missing" }],
      },
      { picker: true },
    );
    const missingRow = pickerMissing.locator('[data-agent-kind="custom"]');
    await missingRow.getByText("Command not found").waitFor();
    assert.equal(await missingRow.getAttribute("data-agent-runtime"), "missing");
    await shot(pickerMissing, "picker-missing");
  },
);
