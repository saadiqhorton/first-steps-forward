// Updating the ADE servers this app is connected to, against fixture servers that answer
// /api/update like src/local/self-update.mjs does. The real server's guard and installer are
// covered by src/local/pairing.tls.test.mjs and src/local/self-update.test.mjs.
import { expect, test } from "@playwright/test";
import { startFixture, type Fixture } from "../test/fixtures/ade-fixture.ts";
import { launch, main, type Launched } from "./helpers.ts";

let l: Launched | null = null;
const fixtures: Fixture[] = [];
test.afterEach(async () => {
  await l?.close();
  await Promise.all(fixtures.splice(0).map((f) => f.close()));
  l = null;
});

async function connect(origin: string) {
  const res = await l!.shell.evaluate((o) => window.adeDesktop.connectAddress(o), origin);
  expect(res.ok).toBe(true);
  await expect.poll(() => main(l!.app, (api) => api.views().filter((v) => v.painted).length)).toBeGreaterThan(0);
}

test("a server with a newer ADE shows a quiet marker and an Update entry; updating shows progress, then Updated to 0.1.18", async () => {
  const s = await startFixture({ name: "alpha", hello: true, update: { version: "0.1.17", latest: "0.1.18", stepMs: 1500 } });
  fixtures.push(s);
  l = await launch();
  const { shell } = l;
  await connect(s.origin);
  const item = shell.locator("[data-rail-id]").first();
  await expect(item.locator("[data-role=update-available]")).toHaveCount(1);
  await expect(item).toHaveAttribute("aria-label", /Update available: 0\.1\.18/);
  // The server's "…" menu in the title bar.
  await shell.getByRole("button", { name: /alpha menu/ }).click();
  await shell.getByRole("menuitem", { name: /Update ADE on / }).click();
  const panel = shell.locator("[data-role=about]");
  const status = panel.locator("[data-role=server-update-status]");
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const text = ((await status.textContent().catch(() => null)) ?? "").trim();
        if (text) seen.add(text);
        return text;
      },
      { timeout: 30_000, intervals: [40] },
    )
    .toBe("Updated to 0.1.18");
  expect([...seen].some((t) => /^Installing ADE 0\.1\.18/.test(t)), [...seen].join(" | ")).toBe(true);
  expect([...seen].some((t) => /Updating… ADE will restart when agents are idle/.test(t)), [...seen].join(" | ")).toBe(true);
  expect([...seen].some((t) => t === "Reconnecting…"), [...seen].join(" | ")).toBe(true);
  // Nothing newer is offered any more.
  await expect(item.locator("[data-role=update-available]")).toHaveCount(0);
  await expect(panel.locator("[data-role=server-update-start]")).toHaveCount(0);
});

test("a source checkout says to git pull and has no update button, marker or menu entry", async () => {
  const s = await startFixture({ name: "dev", hello: true, update: { canUpdate: false, message: "This ADE runs from a source checkout. Update it there with `git pull`." } });
  fixtures.push(s);
  l = await launch();
  const { shell } = l;
  await connect(s.origin);
  await expect(shell.locator("[data-role=update-available]")).toHaveCount(0);
  await shell.getByRole("button", { name: "About and updates" }).click();
  const panel = shell.locator("[data-role=about]");
  await expect(panel.locator("[data-role=server-update-note]")).toHaveText("This ADE runs from a source checkout. Update it there with git pull.");
  await expect(panel.locator("[data-role=server-update-start]")).toHaveCount(0);
  await shell.keyboard.press("Escape");
  await shell.getByRole("button", { name: /dev menu/ }).click();
  await expect(shell.getByRole("menuitem", { name: /Update ADE on/ })).toHaveCount(0);
});

test("a server that doesn't trust this device (403) shows nothing", async () => {
  // The fixture answers /api/update with 403 until it has its sign-in cookie, as ADE does for a token-only peer.
  const s = await startFixture({ name: "locked", auth: true, token: "t", hello: true, update: { latest: "0.1.18" } });
  fixtures.push(s);
  l = await launch();
  const { shell, app } = l;
  const res = await shell.evaluate((o) => window.adeDesktop.connectAddress(o), s.origin);
  expect(res.ok).toBe(true);
  await main(app, (api) => api.checkServerUpdates(true));
  expect(await main(app, (api) => api.state().servers.map((v) => v.update))).toEqual([null]);
  await expect(shell.locator("[data-role=update-available]")).toHaveCount(0);
  expect(s.hits.filter((h) => h.includes("/api/update")).length).toBeGreaterThan(0);
});

const AGENTS = [
  { id: "codex", name: "Codex", installed: true, signedIn: true },
  { id: "claude", name: "Claude Code", installed: true, signedIn: true },
  { id: "pi", name: "Pi", installed: false, signedIn: false },
  { id: "gemini", name: "Gemini CLI", installed: true, signedIn: false },
];
const NEEDS = {
  from: "0.1.17",
  to: "0.1.18",
  changes: [{ id: "c1", title: "Add a fourth line", reason: "It conflicts with ADE 0.1.18 in src/feature.txt.", agentId: "codex" }],
};

test("an update that needs you shows Customize's choices; another agent and model are sent to its retry route", async () => {
  const s = await startFixture({
    name: "custom",
    hello: true,
    agents: AGENTS,
    models: { claude: [{ id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }], codex: [{ id: "gpt-5", label: "GPT-5" }] },
    update: { version: "0.1.17", latest: "0.1.18", needsYou: NEEDS, stepMs: 300 },
  });
  fixtures.push(s);
  l = await launch();
  const { shell } = l;
  await connect(s.origin);
  const item = shell.locator("[data-rail-id]").first();
  await expect(item.locator("[data-role=update-needs-you]")).toHaveCount(1);
  await expect(item).toHaveAttribute("aria-label", /Update needs you/);
  await shell.getByRole("button", { name: "About and updates" }).click();
  const panel = shell.locator("[data-role=about]");
  await expect(panel.locator("[data-role=update-needs-you]")).toContainText("Update needs you on ");
  await expect(panel.locator("[data-role=update-change-reason]")).toContainText("conflicts with ADE 0.1.18");
  const agent = panel.locator("[data-role=update-agent]");
  // Defaults to the change's own agent; agents that can't run are greyed out with the reason.
  await expect(agent).toHaveValue("codex");
  await expect(agent.locator("option[value=pi]")).toBeDisabled();
  await expect(agent.locator("option[value=pi]")).toHaveText(/Pi \(Not installed\)/);
  await expect(agent.locator("option[value=gemini]")).toBeDisabled();
  await expect(agent.locator("option[value=gemini]")).toHaveText(/Not signed in/);
  await agent.selectOption("claude");
  const model = panel.locator("[data-role=update-model]");
  await expect(model.locator("option[value=sonnet]")).toHaveCount(1);
  await model.selectOption("sonnet");
  await panel.getByRole("button", { name: "Let the agent try again" }).click();
  await expect.poll(() => s.updateRequests.filter((r) => r.path.endsWith("/retry")).length).toBe(1);
  expect(s.updateRequests.find((r) => r.path === "/api/customize/update/retry")?.body).toEqual({ changeId: "c1", agentId: "claude", model: "sonnet" });
  // Progress names the agent and model, then the update finishes.
  const status = panel.locator("[data-role=server-update-status]");
  await expect(status).toContainText("Trying again with Claude Code · sonnet");
  await expect(status).toHaveText("Updated to 0.1.18", { timeout: 20_000 });
});

test("the original agent with no model sends only the change; Stay and Update without it use Customize's routes", async () => {
  const s = await startFixture({ name: "custom", hello: true, agents: AGENTS, update: { version: "0.1.17", latest: "0.1.18", needsYou: NEEDS, stepMs: 200 } });
  fixtures.push(s);
  l = await launch();
  const { shell } = l;
  await connect(s.origin);
  await shell.getByRole("button", { name: "About and updates" }).click();
  const panel = shell.locator("[data-role=about]");
  await expect(panel.locator("[data-role=update-agent]")).toHaveValue("codex");
  // No models listed for this agent: a free-form model id is offered, and the CLI's hint stays honest.
  await expect(panel.locator("input[data-role=update-model]")).toBeVisible();
  await panel.getByRole("button", { name: "Stay on 0.1.17" }).click();
  await expect(panel.locator("[data-role=server-update-status]")).toContainText("Staying on", { timeout: 10_000 });
  expect(s.updateRequests.find((r) => r.path === "/api/customize/update/stay")?.body).toBeNull();
});

test("a rejected retry shows the server's own error and keeps the choices", async () => {
  const s = await startFixture({ name: "custom", hello: true, agents: AGENTS, update: { version: "0.1.17", latest: "0.1.18", needsYou: NEEDS, rejectRetry: 'claude has no model called "nope".' } });
  fixtures.push(s);
  l = await launch();
  const { shell } = l;
  await connect(s.origin);
  await shell.getByRole("button", { name: "About and updates" }).click();
  const panel = shell.locator("[data-role=about]");
  await panel.locator("[data-role=update-agent]").selectOption("claude");
  await panel.locator("input[data-role=update-model]").fill("nope");
  await panel.getByRole("button", { name: "Let the agent try again" }).click();
  await expect(panel.locator("[data-role=update-choice-error]")).toHaveText('claude has no model called "nope".');
  await expect(panel.getByRole("button", { name: "Let the agent try again" })).toBeEnabled();
  expect(s.updateRequests.find((r) => r.path.endsWith("/retry"))?.body).toEqual({ changeId: "c1", agentId: "claude", model: "nope" });
});

test("Update without it sends the change id to Customize's skip route", async () => {
  const s = await startFixture({ name: "custom", hello: true, agents: AGENTS, update: { version: "0.1.17", latest: "0.1.18", needsYou: NEEDS, stepMs: 200 } });
  fixtures.push(s);
  l = await launch();
  const { shell } = l;
  await connect(s.origin);
  await shell.getByRole("button", { name: "About and updates" }).click();
  await shell.locator("[data-role=about]").getByRole("button", { name: "Update without it" }).click();
  await expect.poll(() => s.updateRequests.find((r) => r.path === "/api/customize/update/skip")?.body ?? null).toEqual({ changeId: "c1" });
});

test("connecting asks the server to check the registry now, not from its last answer", async () => {
  const s = await startFixture({ name: "fresh", hello: true, update: { version: "0.1.20", latest: "0.1.21" } });
  fixtures.push(s);
  l = await launch();
  await connect(s.origin);
  await expect.poll(() => s.updateRequests.some((r) => r.method === "POST" && r.path === "/api/update/check")).toBe(true);
  await expect(l.shell.locator("[data-rail-id]").first()).toHaveAttribute("aria-label", /Update available: 0\.1\.21/);
});
