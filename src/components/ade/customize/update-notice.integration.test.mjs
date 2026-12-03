// The update notice's "Let the agent try again": the user picks which agent and model fixes the
// change, and the route gets exactly that. The real notice, API client and agent-selection hook
// run in a browser; the store, the agent picker and the switch card are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const executablePath = process.env.ADE_TEST_CHROMIUM || "/usr/bin/chromium";

test(
  "Let the agent try again defaults to the change's agent and sends the chosen agent and model",
  { skip: !existsSync(executablePath) },
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ade-update-notice-"));
    const source = path.resolve("src");
    await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
    const write = (name, text) => writeFile(path.join(root, name), text);
    await write(
      "index.html",
      '<div id="root"></div><script type="module" src="fixture.jsx"></script>',
    );
    await write(
      "store.js",
      `const agents = [
        {id:"codex",name:"Codex",installed:true,signedIn:true},
        {id:"claude",name:"Claude Code",installed:true,signedIn:true},
      ];
      export const useAdeState = (select) => select({agents});`,
    );
    await write(
      "agent.jsx",
      `import React from "react";
      export const agentChipLabel = (sel, agents) => ({
        title: agents.find((a) => a.id === sel.agentId)?.name ?? sel.agentId,
        subtitle: sel.model || "Default model",
      });
      export const AgentPicker = ({value, onChange, onClose}) => (
        <div role="dialog" aria-label="Agent picker">
          <button onClick={() => onChange({...value, agentId: "claude", model: ""})}>Claude Code</button>
          <button onClick={() => { onChange({...value, model: "opus"}); onClose(); }}>opus</button>
        </div>
      );`,
    );
    await write("switch.jsx", "export const SwitchCard = () => null;");
    await write(
      "fixture.jsx",
      `
      import React from "react";
      import {createRoot} from "react-dom/client";
      import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
      import {UpdateNotice} from "${path.join(source, "components/ade/customize/UpdateNotice.tsx")}";
      window.bodies = [];
      window.fetch = async (url, init) => {
        window.bodies.push({url: String(url), body: JSON.parse(init.body)});
        return new Response("{}", {status: 202, headers: {"content-type": "application/json"}});
      };
      const state = {
        setup: {status: "ready"}, changes: [], switch: {status: "idle"},
        update: {from: "1.0.0", to: "1.1.0", status: "needs-you", changes: [
          {id: "c1", title: "Copy log", status: "needs-you", agentId: "codex", reason: "Conflicts."},
        ]},
      };
      createRoot(document.getElementById("root")).render(
        <QueryClientProvider client={new QueryClient()}><UpdateNotice state={state}/></QueryClientProvider>
      );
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
          { find: "./SwitchCard", replacement: path.join(root, "switch.jsx") },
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
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const open = async () => {
      await page.goto(server.resolvedUrls.local[0]);
      await page.getByRole("button", { name: "Let the agent try again" }).click();
    };

    // The default is the change's own agent, with no model, and only the change id is sent.
    await open();
    const group = page.getByRole("group", { name: "Try again with" });
    await group.getByText("Codex", { exact: true }).waitFor();
    await group.getByText("Default model").waitFor();
    await group.getByRole("button", { name: "Try again" }).click();
    await page.waitForFunction(() => window.bodies.length === 1);
    assert.deepEqual(await page.evaluate(() => window.bodies), [
      { url: "/api/customize/update/retry", body: { changeId: "c1" } },
    ]);

    // Choosing another agent and model sends both.
    await open();
    await group.locator("button[aria-haspopup=dialog]").click();
    await page.getByRole("dialog", { name: "Agent picker" }).getByText("Claude Code").click();
    await page.getByRole("dialog", { name: "Agent picker" }).getByText("opus").click();
    await group.getByText("Claude Code", { exact: true }).waitFor();
    await group.getByRole("button", { name: "Try again" }).click();
    await page.waitForFunction(() => window.bodies.length === 1);
    assert.deepEqual(await page.evaluate(() => window.bodies), [
      {
        url: "/api/customize/update/retry",
        body: { changeId: "c1", agentId: "claude", model: "opus" },
      },
    ]);

    // Cancel closes the chooser without asking anything.
    await open();
    await group.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await group.count(), 0);
    assert.deepEqual(await page.evaluate(() => window.bodies), []);
    assert.deepEqual(errors, []);
  },
);
