import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanTsxText } from "../../../scripts/token-audit.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(rel) {
  return readFileSync(path.join(REPO, rel), "utf8");
}

test("design/components docs point at files that exist", () => {
  const dir = path.join(REPO, "design", "components");
  const missing = [];
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".md"))) {
    const text = readFileSync(path.join(dir, name), "utf8");
    const sources = [...text.matchAll(/`([^`]+)`/g)]
      .map((match) => match[1])
      .filter(
        (value) =>
          value.startsWith("src/") || value.startsWith("desktop/") || value.startsWith("scripts/"),
      )
      .filter((value) => !value.includes("*") && !value.includes("|"));
    for (const rel of sources) {
      const file = rel.replace(/,.*/, "").trim();
      if (!existsSync(path.join(REPO, file))) missing.push(`${name}: ${file}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("thinking control keeps a single label in source", () => {
  const src = read("src/components/fsf/SessionMessage.tsx");
  assert.match(src, /aria-expanded=\{thinkingOpen\}/);
  assert.match(src, /thinkingOpen \? "Hide thinking" : "Show thinking"/);
  assert.doesNotMatch(src, /<span className="show">Show thinking<\/span>/);
});

test("agent picker stacks under 44rem and has no 720px min width", () => {
  const src = read("src/components/fsf/AgentPicker.tsx");
  assert.doesNotMatch(src, /min-w-\[720px\]/);
  assert.match(src, /@container\/picker/);
  assert.match(src, /grid-cols-1/);
  assert.match(src, /@\[44rem\]\/picker:grid-cols-/);
  assert.match(src, /overflow-y-auto @\[44rem\]\/picker:overflow-hidden/);
});

test("collapse hit target is 24px and mic chevron is w-7", () => {
  assert.match(read("src/tokens.css"), /--size-hit-collapse:\s*24px/);
  assert.match(read("src/components/fsf/DictationControl.tsx"), /h-9 w-7/);
});

test("composer file input has an accessible name", () => {
  const src = read("src/components/fsf/ComposerAttachments.tsx");
  assert.equal((src.match(/aria-label="Attach files"/g) || []).length, 1);
  assert.match(src, /aria-label="Choose files"/);
});

test("FSF :root sets a visible --focus-ring", () => {
  const css = read("src/styles.css");
  assert.match(css, /--focus-ring:\s*var\(--accent\)/);
  assert.doesNotMatch(css, /:root[^{]*\{[^}]*--focus-ring:\s*transparent/);
});

test("product buttons own disabled opacity; failureKind banners cover stopped", () => {
  assert.doesNotMatch(read("src/styles.css"), /\.btn-amber[^{]*\{[^}]*opacity-50/);
  const session = read("src/components/fsf/SessionView.tsx");
  assert.match(session, /session\.status === "stopped" && session\.failureKind/);
  assert.match(session, /Agents settings/);
  assert.doesNotMatch(session, /Agents \(settings\)/);
});

test("relative time is one helper with just now", () => {
  const helper = read("src/lib/fsf/timeAgo.mjs");
  assert.match(helper, /return "just now"/);
  assert.doesNotMatch(read("src/components/fsf/WorkspaceHub.tsx"), /Just now/);
  assert.match(read("src/components/fsf/WorkspaceHub.tsx"), /plainPreview/);
});

test("scratch TSX with raw colour and Layer-1 names fails the audit", () => {
  const errors = [];
  const warnings = [];
  scanTsxText(
    "src/components/fsf/scratch.tsx",
    `export const x = () => <div className="bg-[#ff00aa] text-ink" />;\n`,
    errors,
    warnings,
  );
  assert.ok(errors.some((item) => item.rule === "tsx-raw-color"));
  assert.ok(errors.some((item) => item.rule === "tsx-layer1-name"));
});

test("HarnessDialog uses Radix Dialog", () => {
  const src = read("src/components/fsf/HarnessDialog.tsx");
  assert.match(src, /from "@\/components\/ui\/dialog"/);
  assert.match(src, /showClose=\{false\}/);
  assert.doesNotMatch(src, /fixed inset-0 z-50 grid place-items-center/);
  assert.doesNotMatch(src, /id="harness-title"/);
});

test("slop leftovers stay out of product overlays and empty states", () => {
  const dialog = read("src/components/ui/dialog.tsx");
  assert.doesNotMatch(dialog, /zoom-in-95|animate-in|tw-animate/);
  assert.doesNotMatch(dialog, /text-center sm:text-left/);
  assert.match(dialog, /flex flex-col gap-1\.5 text-left/);
  assert.match(dialog, /shadow-floating/);
  assert.match(dialog, /aria-label="Close"/);
  assert.match(dialog, /leading-\[normal\].*min-h-7|min-h-7.*leading-\[normal\]/);
  assert.doesNotMatch(dialog, /sr-only">Close/);
  assert.match(read("src/components/ui/tabs.tsx"), /disabled:opacity-\(--opacity-disabled\)/);
  assert.match(read("src/styles.css"), /@keyframes collapsible-down/);
  assert.match(read("src/styles.css"), /@keyframes collapsible-up/);
  assert.match(read("src/components/fsf/SessionMessage.tsx"), /animate-collapsible-up/);
  assert.match(read("src/components/fsf/Composer.tsx"), /data-fsf-overlay/);
  assert.doesNotMatch(read("src/styles.css"), /tw-animate-css/);
  assert.doesNotMatch(read("src/components/fsf/browser/BrowserMiniPlayer.tsx"), /backdrop-blur/);
  assert.doesNotMatch(read("src/components/fsf/customize/SwitchCard.tsx"), /backdrop-blur/);
  assert.match(
    read("src/components/ui/dropdown-menu.tsx"),
    /font-mono text-2xs text-muted-foreground/,
  );
  assert.doesNotMatch(read("src/routes/__root.tsx"), /you're looking for/);
  assert.match(
    read("src/components/fsf/NotFoundPage.tsx"),
    /not a project, session, or workspace page/,
  );
  const processes = read("src/routes/p.$projectId.processes.tsx");
  assert.doesNotMatch(processes, /font-mono text-\(length:--text-xs\) text-muted-foreground">FSF/);
  assert.doesNotMatch(read("src/components/fsf/CustomAcpSection.tsx"), /SquareTerminal/);
  assert.doesNotMatch(read("src/components/fsf/AgentsPanel.tsx"), />\s*Add ACP harness\s*</);
  assert.doesNotMatch(
    read("src/components/fsf/CustomAcpSection.tsx"),
    /size-8[\s\S]*rounded-sm bg-foreground\/5/,
  );
});

test("scratch shadcn motion, glass, and shadow-lg fail the audit", () => {
  const errors = [];
  const warnings = [];
  scanTsxText(
    "src/components/fsf/scratch.tsx",
    `export const x = () => <div className="zoom-in-95 backdrop-blur-xl tracking-widest shadow-lg" data-accent="violet" />;\n`,
    errors,
    warnings,
  );
  assert.ok(errors.some((item) => item.rule === "tsx-shadcn-motion"));
  assert.ok(errors.some((item) => item.rule === "tsx-glass-blur"));
  assert.ok(errors.some((item) => item.rule === "tsx-tracking-widest"));
  assert.ok(errors.some((item) => item.rule === "tsx-shadow-scale"));
  assert.ok(errors.some((item) => item.rule === "tsx-arc-kit"));
});

test("browser stacking tokens use named layers, not numbered chrome-N values", () => {
  const css = read("src/tokens.css");
  assert.doesNotMatch(css, /--z-chrome-\d+/);
  assert.match(css, /--z-chrome-pointer:\s*2/);
  assert.match(css, /--z-chrome-ui:\s*3/);
  assert.match(css, /--z-chrome-float:\s*4/);
  assert.match(css, /--z-chrome-front:\s*6/);
  assert.match(css, /--z-chrome-notice:\s*7/);
  assert.match(css, /--z-chrome-player:\s*48/);
  assert.match(css, /--z-chrome-sheet:\s*60/);
});

test("font-weight-semibold and Arc violet styles stay removed", () => {
  assert.doesNotMatch(read("src/tokens.css"), /--font-weight-semibold/);
  const foundation = read("src/components/arc/foundation.css");
  assert.doesNotMatch(foundation, /data-accent="violet"/);
  assert.doesNotMatch(foundation, /--arc-gradient/);
  assert.doesNotMatch(foundation, /#7747ff/);
});
