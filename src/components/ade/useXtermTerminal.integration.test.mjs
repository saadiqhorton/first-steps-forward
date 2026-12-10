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
  "the terminal hook opens one styled terminal, forwards typing, and disposes with its element",
  { skip: !existsSync(executablePath) },
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ade-xterm-hook-"));
    const source = path.resolve("src");
    await symlink(path.resolve("node_modules"), path.join(root, "node_modules"));
    await writeFile(
      path.join(root, "index.html"),
      '<div id="root"></div><script type="module" src="/fixture.jsx"></script>',
    );
    await writeFile(
      path.join(root, "fixture.jsx"),
      `
    import React, { useMemo, useState } from "react";
    import { createRoot } from "react-dom/client";
    import { FitAddon } from "@xterm/addon-fit";
    import { useXtermTerminal } from "@/components/ade/useXtermTerminal";
    window.typed = [];
    window.instances = [];
    function Pane({ fontSize, onData }) {
      const addons = useMemo(() => [new FitAddon()], []);
      const options = useMemo(() => ({ fontSize, cursorBlink: false }), [fontSize]);
      const listeners = useMemo(() => ({ onData }), [onData]);
      const { ref, instance } = useXtermTerminal({ options, addons, listeners });
      if (instance && window.instances[window.instances.length - 1] !== instance) {
        window.instances.push(instance);
        window.term = instance;
      }
      return <div ref={ref} style={{ width: 640, height: 240 }} aria-label="terminal" />;
    }
    function App() {
      const [fontSize, setFontSize] = useState(14);
      const [mounted, setMounted] = useState(true);
      const [onData, setOnData] = useState(() => (data) => window.typed.push("first:" + data));
      window.setFontSize = setFontSize;
      window.unmountPane = () => setMounted(false);
      window.swapListener = () => setOnData(() => (data) => window.typed.push("second:" + data));
      return mounted ? <Pane fontSize={fontSize} onData={onData} /> : <p>gone</p>;
    }
    createRoot(document.getElementById("root")).render(<App />);
  `,
    );
    const server = await createServer({
      configFile: false,
      root,
      cacheDir: path.join(root, ".vite-cache"),
      logLevel: "silent",
      plugins: [react()],
      resolve: {
        alias: [{ find: "@", replacement: source }],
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
    const page = await browser.newPage();
    const failures = [];
    page.on("pageerror", (error) => failures.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);

    await page.waitForSelector(".xterm");
    assert.equal(await page.locator(".xterm").count(), 1);
    assert.equal(
      await page.evaluate(() => document.activeElement?.className),
      "xterm-helper-textarea",
      "the terminal takes focus when it opens",
    );
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.querySelector(".xterm-helpers")).position,
      ),
      "absolute",
      "the xterm stylesheet is applied",
    );
    assert.equal(await page.evaluate(() => window.term.options.fontSize), 14);
    assert.equal(await page.evaluate(() => window.term.options.cursorStyle), "underline");

    await page.evaluate(
      () => new Promise((resolve) => window.term.write("hello ade\r\n", resolve)),
    );
    await page.waitForFunction(() =>
      document.querySelector(".xterm-rows")?.textContent.includes("hello ade"),
    );

    await page.keyboard.type("ls");
    assert.deepEqual(await page.evaluate(() => window.typed), ["first:l", "first:s"]);

    await page.evaluate(() => window.swapListener());
    await page.keyboard.type("x");
    assert.deepEqual(
      await page.evaluate(() => window.typed.at(-1)),
      "first:x",
      "listeners are read once, when the terminal is created",
    );

    await page.evaluate(() => window.setFontSize(18));
    await page.waitForFunction(() => window.instances.length === 2);
    assert.equal(await page.locator(".xterm").count(), 1, "the old terminal is removed");
    assert.equal(await page.evaluate(() => window.term.options.fontSize), 18);
    await page.keyboard.type("y");
    assert.equal(
      await page.evaluate(() => window.typed.at(-1)),
      "second:y",
      "a new terminal reads the listeners current at that time",
    );

    await page.evaluate(() => window.unmountPane());
    await page.waitForFunction(() => !document.querySelector(".xterm"));
    assert.deepEqual(failures, []);
  },
);
