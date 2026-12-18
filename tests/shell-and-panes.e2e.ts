import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "./support/project.ts";

test.describe("shell and panes", () => {
  test("the theme button switches to dark mode", async ({ app, screen }) => {
    await app.open("/workspace");
    await screen.getByRole("button", "Switch to dark mode").waitFor();

    await screen.getByRole("button", "Switch to dark mode").tap();

    await expect(screen.getByRole("button", "Switch to light mode")).toBeVisible();
  });

  test("each right-pane tab can be selected", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/conversations`);
    const tabs = ["Activity", "Diff", "Browser", "Terminal", "Processes"];
    await screen.getByRole("tablist", "Right panel").waitFor();

    for (const tab of tabs) {
      await screen.getByRole("tab", tab).tap();
      await screen.getByRole("tab", tab, { selected: true }).waitFor();
    }

    await expect(screen.getByRole("tab", "Processes", { selected: true })).toBeVisible();
    await expect(screen.getByRole("tab", "Activity", { selected: true })).toHaveCount(0);
  });

  test("hiding the right pane shows a control to bring it back", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/conversations`);
    await screen.getByRole("button", "Hide right pane").waitFor();

    await screen.getByRole("button", "Hide right pane").tap();

    await expect(screen.getByRole("button", "Show right pane")).toBeVisible();
  });

  test("the conversation-list toggle stays tappable at phone width", async ({
    app,
    screen,
    browser,
  }) => {
    await browser.setViewport({ width: 390, height: 844 });
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/conversations`);
    const showList = screen.getByRole("button", "Show conversation list");
    await showList.waitFor();

    const bounds = await browser.evaluate(() => {
      const rect = document
        .querySelector('[aria-label="Show conversation list"]')!
        .getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: window.innerWidth };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(bounds.width);

    await showList.tap();
    await screen.getByRole("button", "Hide conversation list").waitFor();
  });

  test("typing in the Luna composer enables Send", async ({ app, screen }) => {
    await app.open("/workspace/assistant");
    await screen.getByRole("heading", "Luna").waitFor();
    const composer = screen.getByRole("textbox", "Describe a change");
    await composer.waitFor();

    await composer.fill("Summarize what changed today");

    await expect(screen.getByRole("button", "Send")).toBeEnabled();
  });

  test("the History button opens the chat history list", async ({ app, screen }) => {
    await app.open("/workspace/assistant");
    await screen.getByRole("heading", "Luna").waitFor();
    await screen.getByRole("button", "Chat history").waitFor();

    await screen.getByRole("button", "Chat history").tap();
    await screen.getByRole("textbox", "Search chat history").waitFor();

    await expect(screen.getByText("No chats yet.")).toBeVisible();
  });

  test("the New chat button reports when no agent is available", async ({ app, screen }) => {
    await app.open("/workspace/assistant");
    await screen.getByRole("heading", "Luna").waitFor();
    await screen.getByRole("button", "New chat").waitFor();

    await screen.getByRole("button", "New chat").tap();

    await expect(screen.getByText("No installed signed-in agent is available.")).toBeVisible();
  });

  test("Run on a built-in workflow opens its project conversations", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/workflows`);
    await screen.getByRole("heading", "Explain this codebase").waitFor();
    await screen.getByRole("link", "Run Explain this codebase").waitFor();

    await screen.getByRole("link", "Run Explain this codebase").tap();

    await expect(browser).toHaveURL(/\/conversations/);
    await expect(
      screen.getByPlaceholder("Add instructions for this workflow (optional)"),
    ).toBeVisible();
  });
});
