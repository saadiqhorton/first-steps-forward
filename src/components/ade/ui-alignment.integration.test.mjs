// Audits the built app (npm run build) for control labels and icons that sit off centre.
// A fixed line-height in a padded control rounds down at browser zooms like 90% and
// lifts the label about a pixel; leading-[normal] plus a min-h keeps it centred.
// The app runs on seeded data, and every menu, popover and dialog a page can open is
// opened and audited too.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const executablePath = process.env.ADE_TEST_CHROMIUM || "/usr/bin/chromium";
const built = path.resolve(".output/public/_shell.html");
// CSS px a label or icon may sit off its control's centre: sub-pixel snapping, not a lift.
const TOLERANCE = 0.6;
// Overlays are opened at 90% only (the zoom that lifts labels); pages are checked at all three.
const RUNS = [
  { zoom: 0.9, width: 1440, overlays: true },
  { zoom: 0.9, width: 390, overlays: true },
  { zoom: 1.25, width: 1440, overlays: false },
];
const PROJECT = "p-demo";
const SESSION = { ready: "s-ready", complete: "s-complete", stopped: "s-stopped" };
const THREAD = "t-luna";

async function newestSource(dir) {
  let newest = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, await newestSource(full));
    else if (/\.(tsx|css)$/.test(entry.name)) newest = Math.max(newest, (await stat(full)).mtimeMs);
  }
  return newest;
}

/** Conversations, Luna, a workflow and a process, so data-filled screens render. */
function seed(projectPath) {
  const at = Date.now() - 3_600_000;
  const message = (id, role, text, offset) => ({ id, role, text, at: at + offset });
  const conversation = (id, status, request, extra) => ({
    id,
    projectId: PROJECT,
    agentId: "codex",
    createdBy: "codex",
    request,
    criteria: "The README explains how to start the app",
    status,
    messages: [
      message(`${id}-u`, "user", request, 0),
      message(
        `${id}-a`,
        "agent",
        "Updated **README.md**:\n\n- added a *Getting started* section\n- `npm run dev` starts it\n\n```sh\nnpm install\nnpm run dev\n```",
        60_000,
      ),
    ],
    changes: [
      {
        path: "README.md",
        added: 4,
        removed: 1,
        hunk: ["@@ -1 +1,4 @@", "-# demo", "+# Demo", "+", "+Run `npm run dev`."],
      },
    ],
    checks: [
      { name: "typecheck", status: "passed", detail: "" },
      { name: "test", status: "failed", detail: "1 failing" },
    ],
    summary: "Added a Getting started section to the README.",
    logs: [],
    model: "gpt-5.5",
    createdAt: at,
    updatedAt: at + 120_000,
    lastUserMessageAt: at,
    ...extra,
  });
  return {
    projects: [
      {
        id: PROJECT,
        name: "demo",
        path: projectPath,
        branch: "main",
        ahead: 0,
        uncommittedFiles: ["README.md"],
        defaultAgent: "codex",
        addedAt: at,
      },
    ],
    sessions: [
      conversation(SESSION.ready, "ready", "Tidy the README and add a getting started section", {
        goal: {
          condition: "The README explains how to install and start the app",
          status: "paused",
          turns: 2,
          turnLimit: 5,
          deadline: at + 1_800_000,
          reason: "The agent asked for input.",
          evidence: "README.md has a Getting started section; npm test still fails.",
        },
      }),
      conversation(SESSION.complete, "complete", "Rename the package", {
        completedAt: at + 200_000,
      }),
      conversation(SESSION.stopped, "stopped", "Add a changelog", {
        failureKind: "provider_quota",
      }),
      conversation("s-blocked", "blocked", "Fix the failing test", {}),
    ],
    processes: [],
    workflows: [
      {
        id: "w-release",
        name: "Release notes",
        description: "Draft release notes from the last tag",
        prompt: "Write release notes for the changes since the last tag.",
      },
    ],
    assistantThreads: [
      {
        id: THREAD,
        title: "Plan the week",
        status: "idle",
        agentId: "codex",
        mode: "chat",
        permission: "plan",
        createdAt: at,
        updatedAt: at + 60_000,
        readAt: at + 60_000,
      },
    ],
    assistantMessages: [
      {
        id: "m1",
        threadId: THREAD,
        role: "user",
        text: "What should I work on?",
        at,
        source: "user",
      },
      {
        id: "m2",
        threadId: THREAD,
        role: "agent",
        text: "Start with the **README** in demo.",
        at: at + 60_000,
      },
    ],
  };
}

const agentRow = (id, name) => ({
  id,
  name,
  short: name,
  tools: `${name} tools`,
  authMethod: "Signed in",
  authNote: "",
  installHint: "",
  installed: true,
  version: "1.0.0",
  signedIn: true,
  carriesConversation: true,
  installMethod: "npm",
  harness: { install: "", update: "" },
});

/** Starts the built ADE on a free port with HOME in a temp folder, never ~/.ade. */
async function startAde(t) {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "ade-ui-alignment-"));
  const home = path.join(sandbox, "home");
  const project = path.join(sandbox, "demo");
  await mkdir(path.join(home, ".ade"), { recursive: true });
  await mkdir(project);
  await writeFile(path.join(project, "README.md"), "# demo\n");
  const git = (...args) => promisify(execFile)("git", args, { cwd: project });
  await git("init", "-q", "-b", "main");
  await git("add", ".");
  await git(
    "-c",
    "user.name=ADE test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "init",
  );
  // An uncommitted edit, so the diff and change views have something to show.
  await writeFile(path.join(project, "README.md"), "# Demo\n\nRun `npm run dev`.\n");
  await writeFile(path.join(home, ".ade", "workspace.json"), JSON.stringify(seed(project)));
  // A fresh probe result, so ADE never runs the real agent CLIs on this machine.
  await writeFile(
    path.join(home, ".ade", "agents-status.json"),
    JSON.stringify({
      fetchedAt: Date.now(),
      agents: [agentRow("codex", "OpenAI Codex"), agentRow("claude", "Claude Code")],
    }),
  );

  const child = spawn(process.execPath, [path.resolve("scripts/start-local.mjs")], {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group, so cleanup also stops the browser ADE starts under the temp HOME.
    detached: process.platform !== "win32",
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  t.after(async () => {
    if (child.exitCode === null) {
      // The agent browser can hold up a polite stop; this ADE and its temp HOME are throwaway.
      const signal = (name) =>
        process.platform === "win32" ? child.kill(name) : process.kill(-child.pid, name);
      signal("SIGTERM");
      const stopped = await Promise.race([exited, delay(5_000).then(() => false)]);
      if (stopped === false) {
        signal("SIGKILL");
        await exited;
      }
    }
    await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const url = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`ADE did not start:\n${output}`)), 30_000);
    const read = (chunk) => {
      output += chunk;
      const match = output.match(/listening on (http:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) => reject(new Error(`ADE exited with ${code}:\n${output}`)));
  });
  const connector = await fetch(`${url}/api/connectors`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ preset: "exa", luna: true, projects: "all" }),
  });
  assert.ok(connector.ok, await connector.clone().text());
  return url;
}

/**
 * Labels and icons off their control's centre, measured inside the control's borders.
 * Labels: the block of text (one line or several) against the box, vertically.
 * Icon-only controls: the icon's centre against the box, on both axes.
 */
function offCentre() {
  const found = [];
  const controls = "button, a, [role=tab], [role=menuitem], [role=option], summary, label, select";
  const visible = (el, style) =>
    style.visibility !== "hidden" &&
    Number(style.opacity) !== 0 &&
    !el.closest("[aria-hidden=true]");
  for (const el of document.querySelectorAll(controls)) {
    const box = el.getBoundingClientRect();
    if (!box.width || box.height < 14 || box.height > 64) continue;
    const style = getComputedStyle(el);
    if (!visible(el, style) || style.display === "inline") continue; // inline links sit in prose
    if (el.classList.contains("card-panel")) continue; // a card holds several blocks
    // A field's label sits above or beside its input; it is not a control to centre in.
    if (
      el.matches("select") ||
      el.querySelector("input:not([type=checkbox]):not([type=radio]), textarea, select")
    )
      continue;
    const inner = {
      top: box.top + parseFloat(style.borderTopWidth),
      bottom: box.bottom - parseFloat(style.borderBottomWidth),
      left: box.left + parseFloat(style.borderLeftWidth),
      right: box.right - parseFloat(style.borderRightWidth),
    };
    const describe = () => ({
      text: (el.textContent.trim() || el.getAttribute("aria-label") || el.title || "").slice(0, 30),
      cls: (el.getAttribute("class") ?? "").slice(0, 140),
    });
    let top = Infinity;
    let bottom = -Infinity;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || node.parentElement.closest("[aria-hidden=true]")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (!rect.height) continue;
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.bottom);
      }
    }
    if (top !== Infinity) {
      const room = inner.bottom - inner.top - (bottom - top);
      // Text that overflows or fills its box has nothing to centre in.
      if (room < 6 || style.alignItems === "flex-start" || style.alignItems === "start") continue;
      // Above compact-control height it is a content row (title over description), not a control.
      if (box.height > 48) continue;
      const offset = (top + bottom) / 2 - (inner.top + inner.bottom) / 2;
      found.push({ kind: "label", offset: Math.round(offset * 100) / 100, ...describe() });
      continue;
    }
    // Icon-only: exactly one visible svg or img.
    const icons = [...el.querySelectorAll("svg, img")].filter((icon) => {
      const r = icon.getBoundingClientRect();
      return r.width && r.height && !icon.parentElement.closest("svg");
    });
    if (icons.length !== 1) continue;
    const icon = icons[0].getBoundingClientRect();
    if (inner.bottom - inner.top - icon.height < 4 || inner.right - inner.left - icon.width < 4)
      continue;
    const dy = (icon.top + icon.bottom) / 2 - (inner.top + inner.bottom) / 2;
    const dx = (icon.left + icon.right) / 2 - (inner.left + inner.right) / 2;
    const offset = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    found.push({
      kind: Math.abs(dx) > Math.abs(dy) ? "icon x" : "icon y",
      offset: Math.round(offset * 100) / 100,
      ...describe(),
    });
  }
  return found;
}

/** Whether a menu, popover or dialog is open, or the opener left the page. */
function overlayOpen() {
  return [
    ...document.querySelectorAll(
      "[role=dialog], [role=menu], [role=listbox], [aria-expanded=true]",
    ),
  ].some((el) => el.getBoundingClientRect().width > 0);
}

/** Marks the visible controls that open a menu, popover or dialog; returns their names. */
function markOpeners() {
  const opens =
    /^(add|new|import|custom|edit|create|choose|pick|change|more|settings|agents|projects|open menu)\b/i;
  const never =
    /(remove|delete|discard|stop|reset|sign out|uninstall|clear|send|run|start|restart|keep|apply|mark|reopen)/i;
  const names = [];
  for (const el of document.querySelectorAll("button, [role=button], [role=combobox]")) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || el.disabled || el.closest("[role=dialog], [role=menu]"))
      continue;
    const name = (el.getAttribute("aria-label") || el.textContent || el.title || "").trim();
    const popup = el.hasAttribute("aria-haspopup") || el.getAttribute("aria-expanded") === "false";
    if (never.test(name) || !(popup || opens.test(name))) continue;
    el.setAttribute("data-alignment-opener", String(names.length));
    names.push(name.slice(0, 40));
  }
  return names;
}

test(
  "Labels and icons across the app, its menus and its dialogs sit centred at 90% and 125% zoom",
  { skip: !existsSync(executablePath) || !existsSync(built) },
  async (t) => {
    const builtAt = (await stat(built)).mtimeMs;
    assert.ok(
      (await newestSource(path.resolve("src"))) <= builtAt,
      "UI source is newer than .output; run npm run build before this test.",
    );
    const url = await startAde(t);
    const routes = [
      "/",
      "/workspace",
      "/workspace/inbox",
      "/workspace/projects",
      "/workspace/settings",
      "/workspace/connectors",
      "/workspace/customize",
      "/workspace/assistant",
      `/workspace/assistant/${THREAD}`,
      "/projects/add",
      "/tasks/new",
      "/agents",
      "/history",
      "/processes",
      ...["", "/conversations", "/files", "/processes", "/skills", "/workflows"].map(
        (route) => `/p/${PROJECT}${route}`,
      ),
      ...Object.values(SESSION).map((id) => `/p/${PROJECT}/conversations/${id}`),
    ];
    const problems = new Map();
    const seen = new Set();
    const measured = { label: 0, icon: 0 };
    const record = (rows, where) => {
      for (const row of rows) {
        seen.add(row.kind);
        measured[row.kind === "label" ? "label" : "icon"]++;
        if (Math.abs(row.offset) <= TOLERANCE) continue;
        const key = `${row.kind} ${row.cls} ("${row.text}")`;
        if (!problems.has(key)) problems.set(key, `${where}: ${row.offset}px`);
      }
    };
    let openedCount = 0;
    for (const { zoom, width, overlays } of RUNS) {
      // Only the real flag rounds fonts like browser zoom; Playwright's emulated scale does not.
      const browser = await chromium.launch({
        executablePath,
        headless: true,
        args: ["--no-sandbox", `--force-device-scale-factor=${zoom}`],
      });
      try {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const visit = async (route) => {
          // Not networkidle: the app keeps a live event stream open.
          await page.goto(url + route, { waitUntil: "load" });
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(700);
        };
        const at = `${zoom * 100}%, ${width}px wide`;
        // The top bar and panes repeat on every route; open each control once per run.
        const opened = new Set();
        for (const route of routes) {
          await visit(route);
          record(await page.evaluate(offCentre), `${route} at ${at}`);
          if (!overlays) continue;
          const openers = await page.evaluate(markOpeners);
          for (const [index, name] of openers.entries()) {
            if (opened.has(name)) continue;
            opened.add(name);
            const opener = page.locator(`[data-alignment-opener="${index}"]`);
            if (!(await opener.count())) continue;
            await opener.click({ timeout: 2_000 }).catch(() => {});
            await page.waitForTimeout(400);
            if (await page.evaluate(overlayOpen)) openedCount++;
            record(await page.evaluate(offCentre), `${route} → "${name}" at ${at}`);
            // Close it; reload only when something stayed open or the opener navigated.
            await page.keyboard.press("Escape");
            await page.waitForTimeout(150);
            if (page.url() !== url + route || (await page.evaluate(overlayOpen))) {
              await visit(route);
              await page.evaluate(markOpeners);
            }
          }
        }
      } finally {
        await browser.close();
      }
    }
    t.diagnostic(
      `opened ${openedCount} menus and dialogs; measured ${measured.label} labels and ${measured.icon} icon-only controls`,
    );
    // The audit must have reached overlays and icon buttons, or it proves nothing about them.
    assert.ok(openedCount >= 30, `opened only ${openedCount} menus and dialogs`);
    assert.ok(seen.has("icon y") || seen.has("icon x"), "no icon-only controls were measured");
    assert.deepEqual(
      [...problems].map(([key, where]) => `${where} — ${key}`),
      [],
      "Labels: leading-[normal] and a min-h (or btn-xs/sm/md). Icons: grid place-items-center in a square.",
    );
  },
);
