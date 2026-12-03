import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { writeAdeColors, STYLES, REPO } from "./scripts/ade-colors.mjs";

const here = import.meta.dirname;

/** Regenerates renderer/generated/ade-colors.css from ADE's src/styles.css. */
function adeColors(): Plugin {
  return {
    name: "ade-colors",
    buildStart() {
      writeAdeColors();
      this.addWatchFile(STYLES);
    },
  };
}

export default defineConfig({
  main: {
    build: {
      outDir: "out/main",
      // The speech worker is its own file: Electron starts it as a utility process.
      rollupOptions: { input: { index: resolve(here, "main/index.ts"), "speech-worker": resolve(here, "main/speech/worker.ts") } },
    },
  },
  preload: {
    build: {
      outDir: "out/preload",
      // Sandboxed preloads must be CommonJS.
      rollupOptions: {
        input: { index: resolve(here, "preload/index.ts"), speech: resolve(here, "preload/speech.ts") },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: resolve(here, "renderer"),
    plugins: [adeColors(), react()],
    server: { fs: { allow: [REPO] } },
    build: {
      outDir: resolve(here, "out/renderer"),
      rollupOptions: { input: { index: resolve(here, "renderer/index.html") } },
    },
  },
});
