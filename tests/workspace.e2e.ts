import { test, expect } from "e2e";

test.describe("workspace navigation", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/workspace");
    await screen.getByRole("heading", "Home").waitFor();
  });

  test("shows the workspace home", async ({ screen }) => {
    await expect(
      screen.getByText("Projects, decisions and Luna in one local workspace."),
    ).toBeVisible();
    await expect(screen.getByRole("heading", "Frequent workflows")).toBeVisible();
  });

  test("opens the Inbox from the rail", async ({ screen, browser }) => {
    await screen.getByRole("link", "Inbox").tap();
    await screen.getByRole("heading", "Inbox").waitFor();

    await expect(browser).toHaveURL("/workspace/inbox");
    await expect(screen.getByText("All caught up")).toBeVisible();
  });

  test("opens Luna from the rail", async ({ screen, browser }) => {
    await screen.getByRole("link", "Luna").tap();
    await screen.getByRole("heading", "Luna").waitFor();

    await expect(browser).toHaveURL("/workspace/assistant");
  });

  test("opens Connectors from the rail", async ({ screen, browser }) => {
    await screen.getByRole("link", "Connectors").tap();
    await screen.getByRole("heading", "Connectors").waitFor();

    await expect(browser).toHaveURL("/workspace/connectors");
  });

  test("opens Customize ADE from the rail", async ({ screen, browser }) => {
    await screen.getByRole("link", "Customize ADE").tap();
    await screen.getByRole("heading", "Make ADE work the way you do").waitFor();

    await expect(browser).toHaveURL("/workspace/customize");
  });
});
