import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const executablePath =
  process.env.ADE_TEST_CHROMIUM ||
  ["/usr/bin/chromium", "/usr/local/bin/google-chrome", "/usr/bin/google-chrome-stable"].find(
    (bin) => existsSync(bin),
  ) ||
  "/usr/bin/chromium";
const built = path.resolve(".output/public/_shell.html");
const screenshotDir = process.env.ADE_CUSTOM_ACP_SCREENSHOT_DIR;
const FAKE = fileURLToPath(new URL("../../local/acp-fake-agent.test-helper.mjs", import.meta.url));
const PROJECT = "p-demo";
const SESSION = "s-ready";

function agentRow(id, name) {
  return {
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
  };
}

function seed(projectPath) {
  const at = Date.now() - 3_600_000;
  return {
    projects: [
      {
        id: PROJECT,
        name: "demo",
        path: projectPath,
        branch: "main",
        ahead: 0,
        uncommittedFiles: [],
        defaultAgent: "codex",
        addedAt: at,
      },
    ],
    sessions: [
      {
        id: SESSION,
        projectId: PROJECT,
        agentId: "codex",
        createdBy: "codex",
        request: "Tidy the README",
        status: "ready",
        messages: [],
        changes: [],
        checks: [],
        logs: [],
        createdAt: at,
        updatedAt: at,
        lastUserMessageAt: at,
      },
    ],
    processes: [],
    workflows: [],
    assistantThreads: [],
    assistantMessages: [],
  };
}

async function startAde(t, extra = {}) {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "ade-custom-acp-live-"));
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
  await writeFile(path.join(home, ".ade", "workspace.json"), JSON.stringify(seed(project)));
  await writeFile(
    path.join(home, ".ade", "agents-status.json"),
    JSON.stringify({
      fetchedAt: Date.now(),
      agents: [agentRow("codex", "OpenAI Codex"), agentRow("claude", "Claude Code")],
    }),
  );
  if (extra.customAgents) {
    await writeFile(
      path.join(home, ".ade", "custom-acp-agents.json"),
      JSON.stringify({ version: 1, agents: extra.customAgents }),
    );
  }

  const child = spawn(process.execPath, [path.resolve("scripts/start-local.mjs")], {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      PORT: extra.port ?? "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  t.after(async () => {
    if (child.exitCode === null) {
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
  assert.doesNotMatch(url, /:3100(?:\/|$)/);
  return { url, home };
}

async function shot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({
    path: path.join(screenshotDir, `live-${name}.png`),
    animations: "disabled",
  });
}

async function openAgents(page) {
  const settings = page.getByRole("button", { name: "Agents settings" });
  const panel = page.getByTestId("agents-panel");
  await settings.waitFor();
  await settings.click();
  // The conversation route can remount the shell once bootstrap lands. A click
  // before that is lost; retry once rather than waiting on heading level, which
  // Playwright can miss inside the dialog's accessibility tree.
  try {
    await panel.waitFor({ timeout: 8_000 });
  } catch {
    await settings.click();
    await panel.waitFor();
  }
  await page.getByText("Custom ACP").first().waitFor();
}

test(
  "live ADE handshake states against the fake ACP agent",
  { skip: !existsSync(executablePath) || !existsSync(built), timeout: 180_000 },
  async (t) => {
    const { url } = await startAde(t);
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox"],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(url);
    await page.getByRole("button", { name: "Agents settings" }).waitFor();
    await openAgents(page);
    await page.getByText("No custom ACP harnesses yet").waitFor();
    await shot(page, "list-empty");

    await page.getByRole("button", { name: "Add ACP harness" }).click();
    const form = () => page.locator("form[data-state]");
    await form().getByRole("heading", { name: "Add ACP harness" }).waitFor();
    await shot(page, "dialog-add");

    await form().getByRole("textbox", { name: "Name", exact: true }).fill("DeepSeek Harness");
    await form().getByRole("textbox", { name: "Command", exact: true }).fill(process.execPath);
    await form().getByRole("textbox", { name: "Argument 1", exact: true }).fill(FAKE);
    await form().getByRole("textbox", { name: "Argument 2", exact: true }).fill("--profile");
    await form().getByLabel("variable name").fill("TOKEN");
    await form().getByLabel("TOKEN value").fill("live-secret-should-not-appear");
    assert.equal(await form().getByLabel("TOKEN value").getAttribute("type"), "password");
    assert.equal(await page.locator("text=live-secret-should-not-appear").count(), 0);
    await shot(page, "dialog-argv-env");

    await form()
      .getByRole("textbox", { name: "Command", exact: true })
      .fill("definitely-not-an-ade-acp-bin");
    await form().getByRole("button", { name: "Add harness" }).click();
    await form().locator("[data-failure=missing-binary]").waitFor();
    await form().getByText("Command not found").waitFor();
    await shot(page, "fail-missing-binary");
    await form().getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Add ACP harness" }).click();
    await form().getByRole("textbox", { name: "Name", exact: true }).fill("Protocol Fixture");
    await form().getByRole("textbox", { name: "Command", exact: true }).fill(process.execPath);
    await form().getByRole("textbox", { name: "Argument 1", exact: true }).fill(FAKE);
    await form().getByLabel("variable name").fill("FAKE_ACP_PROTOCOL");
    await form().getByLabel("FAKE_ACP_PROTOCOL value").fill("99");
    await form().getByRole("button", { name: "Add harness" }).click();
    await form().locator("[data-failure=protocol]").waitFor({ timeout: 20_000 });
    await form().getByText("This agent speaks a different ACP version").waitFor();
    await shot(page, "fail-protocol");
    await form().getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Add ACP harness" }).click();
    await form().getByRole("textbox", { name: "Name", exact: true }).fill("Silent Fixture");
    await form().getByRole("textbox", { name: "Command", exact: true }).fill(process.execPath);
    await form().getByRole("textbox", { name: "Argument 1", exact: true }).fill("-e");
    await form()
      .getByRole("textbox", { name: "Argument 2", exact: true })
      .fill("setInterval(() => {}, 1000)");
    await form().getByRole("button", { name: "Add harness" }).click();
    await form().locator("[data-failure=timeout]").waitFor({ timeout: 25_000 });
    await form().getByText("Handshake timed out").waitFor();
    await shot(page, "fail-timeout");
    await form().getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Add ACP harness" }).click();
    await form().getByRole("textbox", { name: "Name", exact: true }).fill("DeepSeek Harness");
    await form().getByRole("textbox", { name: "Command", exact: true }).fill(process.execPath);
    await form().getByRole("textbox", { name: "Argument 1", exact: true }).fill(FAKE);
    await form().getByLabel("variable name").fill("FAKE_ACP_INIT_DELAY_MS");
    await form().getByLabel("FAKE_ACP_INIT_DELAY_MS value").fill("4000");
    await form().getByRole("button", { name: "Add harness" }).click();
    await form().getByRole("heading", { name: "Checking the handshake" }).waitFor();
    await shot(page, "validating");
    await form().getByRole("heading", { name: "Harness saved" }).waitFor({ timeout: 20_000 });
    await shot(page, "saved");
    await form()
      .getByRole("button", { name: "Done" })
      .click()
      .catch(() => {});
    await page.getByText("DeepSeek Harness").waitFor();
    await page.locator("[data-custom-acp-list=ready]").waitFor();
    await shot(page, "list-populated");

    await page.getByRole("button", { name: "Edit DeepSeek Harness" }).click();
    const edit = page.getByRole("dialog").filter({ hasText: "Edit DeepSeek Harness" });
    await edit.getByText("Saved").waitFor();
    assert.equal(await edit.getByLabel("FAKE_ACP_INIT_DELAY_MS value").inputValue(), "");
    await shot(page, "dialog-edit-hidden-env");
    await edit.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Remove DeepSeek Harness" }).click();
    await page.getByText("Remove DeepSeek Harness?").waitFor();
    await shot(page, "delete-confirm");
    await page.getByRole("button", { name: "Keep harness" }).click();

    await page.keyboard.press("Escape");
    await page.goto(`${url}/p/${PROJECT}/conversations/${SESSION}`);
    await page.locator(".agent-chip").click();
    const picker = page.getByRole("dialog", { name: "Agent picker" });
    await picker.waitFor();
    const custom = picker.locator('[data-agent-kind="custom"]');
    await custom.getByText("DeepSeek Harness").waitFor();
    await custom.getByText("Custom ACP").waitFor();
    await shot(page, "picker-ready");
  },
);

test(
  "live ADE shows a custom harness whose command is missing",
  { skip: !existsSync(executablePath) || !existsSync(built), timeout: 60_000 },
  async (t) => {
    const { url } = await startAde(t, {
      port: "0",
      customAgents: [
        {
          id: "custom-ghost",
          name: "Ghost ACP",
          command: "definitely-not-an-ade-acp-bin",
          args: ["--acp"],
          env: [],
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox"],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${url}/p/${PROJECT}/conversations/${SESSION}`);
    await page.locator(".agent-chip").waitFor();
    await openAgents(page);
    await page.getByText("Ghost ACP").waitFor();
    await page.getByText("Command not found").waitFor();
    await shot(page, "list-missing");
    await page.keyboard.press("Escape");
    await page.locator(".agent-chip").click();
    const row = page.locator('[data-agent-kind="custom"]');
    await row.getByText("Ghost ACP").waitFor();
    await row.getByText("Command not found").waitFor();
    await shot(page, "picker-missing");
  },
);
