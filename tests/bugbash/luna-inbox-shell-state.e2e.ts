import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

test.describe("Luna and inbox charter", () => {
  test("empty inbox filters remain clear and Ask Luna navigates", async ({
    app,
    screen,
    browser,
  }) => {
    await app.open("/workspace/inbox");
    await screen.getByRole("heading", "Inbox").waitFor();
    await expect(screen.getByText("All caught up")).toBeVisible();

    await screen.getByRole("checkbox", "Snoozed").tap();
    await expect(screen.getByText("All caught up")).toBeVisible();
    await screen.getByRole("checkbox", "Completed").tap();
    await expect(screen.getByText("All caught up")).toBeVisible();

    await screen.getByRole("link", "Ask Luna").tap();
    await screen.getByRole("heading", "Luna").waitFor();
    await expect(browser).toHaveURL("/workspace/assistant");
  });

  test("each starter chip fills Luna's composer without sending", async ({ app, screen }) => {
    await app.open("/workspace/assistant");
    await screen.getByRole("heading", "Luna").waitFor();
    const composer = screen.getByRole("textbox", "Describe a change");
    const prompts = [
      "What changed while I was away?",
      "Start a task in another project",
      "Ask a project how its work is going",
    ];

    for (const prompt of prompts) {
      await screen.getByRole("button", prompt).tap();
      await expect(composer).toHaveValue(prompt);
      await expect(screen.getByRole("button", "Send")).toBeEnabled();
      await expect(screen.getByRole("heading", "Luna")).toBeVisible();
    }
  });
});

test.describe("shell-state charter", () => {
  test("theme and hidden-pane state persist across reload, selected tab resets", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/conversations`);
    await screen.getByRole("tablist", "Right panel").waitFor();

    await screen.getByRole("button", "Switch to dark mode").tap();
    await screen.getByRole("tab", "Terminal").tap();
    await screen.getByRole("button", "Hide right pane").tap();
    await screen.getByRole("button", "Show right pane").waitFor();
    await browser.reload();

    await screen.getByRole("button", "Switch to light mode").waitFor();
    await screen.getByRole("button", "Show right pane").waitFor();
    await screen.getByRole("button", "Show right pane").tap();
    await screen.getByRole("tab", "Browser", { selected: true }).waitFor();
  });
});
