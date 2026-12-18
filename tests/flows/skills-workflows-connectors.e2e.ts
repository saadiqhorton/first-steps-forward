import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

test.describe("skills, workflows, connectors and devices", () => {
  test("saves a renamed skill and lists it after a reload", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/skills`);
    await screen.getByRole("button", "New skill").waitFor();
    await screen.getByRole("button", "New skill").tap();
    await screen.getByLabel("Name").waitFor();

    await screen.getByLabel("Description").fill("A saved fixture skill.");
    await screen.getByRole("button", "Save changes").tap();
    await screen.getByRole("button", "Edit").waitFor();
    await screen.getByRole("button", "Edit").tap();

    await screen.getByLabel("Name").fill("discard-this-edit");
    await screen.getByRole("button", "Cancel").tap();
    await screen.getByRole("button", "Edit").waitFor();
    await screen.getByRole("button", "Edit").tap();
    await expect(screen.getByLabel("Name")).toHaveValue("new-skill");

    await screen.getByLabel("Name").fill("e2e-review-helper");
    await screen.getByLabel("Description").fill("Use when reviewing the e2e fixture project.");
    await screen.getByRole("button", "Save changes").tap();
    await screen.getByRole("heading", "e2e-review-helper").waitFor();

    await browser.reload();
    await screen.getByRole("group", "Skill filters").getByRole("button", "This project").tap();
    await screen.getByText("e2e-review-helper").waitFor();

    await expect(screen.getByText("e2e-review-helper")).toBeVisible();
  });

  test("Cancel discards a newly-created skill", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/skills`);
    await screen.getByText("No skills yet. Import a package, or write one here.").waitFor();

    await screen.getByRole("button", "New skill").tap();
    await screen.getByLabel("Name").fill("draft-skill");
    await screen.getByRole("button", "Cancel").tap();

    await expect(
      screen.getByText("No skills yet. Import a package, or write one here."),
    ).toBeVisible();
    await expect(screen.getByRole("button", "draft-skill")).toHaveCount(0);
  });

  test("opens the explain workflow prefilled in the project's conversations", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/workflows`);
    await screen.getByRole("heading", "Explain this codebase").waitFor();

    await screen.getByRole("link", "Run Explain this codebase").tap();
    await screen.getByRole("heading", "What are you working on?").waitFor();

    await expect(browser).toHaveURL(`/p/${id}/conversations`);
    await expect(screen.getByRole("button", "Remove Explain this codebase workflow")).toBeVisible();
  });

  test("shows a validation error when an empty custom connector is saved", async ({
    app,
    screen,
  }) => {
    await app.open("/workspace/connectors");
    await screen.getByRole("heading", "Connectors").waitFor();
    await screen.getByRole("button", "Custom connector").tap();
    await screen.getByRole("dialog").waitFor();

    await screen.getByRole("button", "Save connector").tap();

    await expect(screen.getByRole("alert")).toHaveText("Give the connector a name.");
  });

  test("enables the custom connector submit once name and URL are filled", async ({
    app,
    screen,
  }) => {
    await app.open("/workspace/connectors");
    await screen.getByRole("heading", "Connectors").waitFor();
    await screen.getByRole("button", "Custom connector").tap();
    await screen.getByRole("dialog").waitFor();

    await screen.getByRole("dialog").getByLabel("Name").fill("Docs");
    await screen
      .getByRole("dialog")
      .getByLabel("URL", { exact: true })
      .fill("https://example.invalid/mcp");
    await screen.getByRole("dialog").getByRole("button", "Save connector").waitFor();

    await expect(screen.getByRole("dialog").getByRole("button", "Save connector")).toBeEnabled();
  });

  test("shows the ADE password command in the Devices section", async ({ app, screen }) => {
    await app.open("/workspace/settings");
    await screen.getByRole("region", "Devices").waitFor();

    await expect(screen.getByRole("region", "Devices").getByText("ade password")).toBeVisible();
  });
});
