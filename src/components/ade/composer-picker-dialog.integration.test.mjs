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
  "Run in the harness dialog stays open when opened from the Composer picker",
  { skip: !existsSync(executablePath), timeout: 60_000 },
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ade-composer-harness-"));
    const source = path.resolve("src");
    await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
    await writeFile(
      path.join(root, "index.html"),
      '<div id="root"></div><script type="module" src="/fixture.jsx"></script>',
    );
    await writeFile(
      path.join(root, "store.js"),
      `
    export const useAdeState = (select) => select({agents:[{id:'codex',name:'Codex',short:'Codex',installed:true,signedIn:true,installMethod:'npm',version:'1.0.0',updateAvailable:true,latestVersion:'1.1.0',authMethod:'Account',authNote:'Signed in',harness:{install:'npm install',update:'npm install'}}]});
    export const useAde = () => ({
      setDefaultAgent:()=>{},
      harnessCommand:()=>'npm install',
      startHarness: async()=>({agentId:'codex',kind:'update',status:'running',command:'npm install',output:['ok']}),
      refresh:async()=>{},
      refreshAgents:async()=>{},
    });
    export const harnessJob = async()=>({status:'idle', output:[]});
    export const useActiveProject = () => ({id:'p1',name:'Project',defaultAgent:'codex'});
    export const agentModels = async()=>({available:true,models:[{id:'model-one',label:'Model One'}]});
    export const optionCapabilities = async()=>({efforts:['low'],speeds:['fast'],permissions:['build'],permissionLabels:{build:'Build'},permissionNotes:{build:'Build'}});
  `,
    );
    await writeFile(
      path.join(root, "fixture.jsx"),
      `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
    import {Composer} from '@/components/ade/Composer';
    import '@/styles.css';
    function App() {
      const [selection,setSelection] = useState({agentId:'codex',model:'model-one',effort:'',speed:'',permission:'build'});
      return <Composer projectId="p1" mode="new" selection={selection} onSelectionChange={setSelection} branch="main" placeholder="Message" sending={false} onSend={async()=>true} />;
    }
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><App /></QueryClientProvider>);
  `,
    );
    const server = await createServer({
      configFile: false,
      root,
      cacheDir: path.join(root, ".vite-cache"),
      logLevel: "silent",
      plugins: [react(), (await import("@tailwindcss/vite")).default()],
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
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByTestId("choose-agent").click();
    await page.getByTestId("agent-picker").waitFor();
    await page.getByTestId("harness-update-codex").click();
    const dialog = page.getByTestId("harness-dialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Run" }).click();
    assert.equal(await page.getByTestId("harness-dialog").count(), 1);
    assert.equal(await page.getByTestId("agent-picker").count(), 1);
  },
);
