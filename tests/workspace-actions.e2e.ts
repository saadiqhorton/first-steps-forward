import { test, expect } from "e2e";

test.describe("workspace actions", () => {
  test("opens the custom connector form", async ({ app, screen }) => {
    await app.open("/workspace/connectors");
    await screen.getByRole("heading", "Connectors").waitFor();

    await screen.getByRole("button", "Custom connector").tap();
    await screen.getByRole("dialog").waitFor();

    await expect(screen.getByRole("dialog").getByText("Server name agents see")).toBeVisible();
    await expect(screen.getByRole("dialog").getByText("URL", { exact: true })).toBeVisible();
  });

  test("shows the empty state for the Snoozed filter", async ({ app, screen }) => {
    await app.open("/workspace/inbox");
    await screen.getByRole("heading", "Inbox").waitFor();

    await screen.getByRole("checkbox", "Snoozed").tap();
    await screen.getByRole("checkbox", "Snoozed", { checked: true }).waitFor();

    await expect(screen.getByText("All caught up")).toBeVisible();
  });

  test("shows the empty state for the Completed filter", async ({ app, screen }) => {
    await app.open("/workspace/inbox");
    await screen.getByRole("heading", "Inbox").waitFor();

    await screen.getByRole("checkbox", "Completed").tap();
    await screen.getByRole("checkbox", "Completed", { checked: true }).waitFor();

    await expect(screen.getByText("All caught up")).toBeVisible();
  });

  test("Add project opens the add project dialog", async ({ app, screen, browser }) => {
    await app.open("/workspace/projects");
    const addProject = screen.getByRole("button", "Add project").first();
    await addProject.waitFor();

    await addProject.tap();
    await screen.getByRole("dialog").waitFor();

    await expect(screen.getByText("Point FSF at a local folder on this machine.")).toBeVisible();
    await expect(browser).toHaveURL("/workspace/projects");
  });
});
