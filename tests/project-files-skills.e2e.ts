import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "./support/project.ts";

test.describe("project files and skills", () => {
  test("shows a source file's content in the explorer", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", "src").waitFor();

    await screen.getByRole("treeitem", "src").tap();
    await screen.getByRole("treeitem", /^index\.ts/).tap();

    await expect(screen.getByText("export const answer = 42;")).toBeVisible();
  });

  test("shows the README in the explorer", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", /^README\.md/).waitFor();

    await screen.getByRole("treeitem", /^README\.md/).tap();

    await expect(screen.getByRole("heading", "Fixture project")).toBeVisible();
  });

  test("opens the skill creation form from New skill", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/skills`);
    await screen.getByRole("button", "New skill").waitFor();

    await screen.getByRole("button", "New skill").tap();

    await expect(screen.getByLabel("Name")).toBeVisible();
    await expect(screen.getByLabel("Description")).toBeVisible();
    await expect(screen.getByLabel("Instructions")).toBeVisible();
  });

  test("switches the skills filter to My FSF", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/skills`);
    await screen.getByRole("group", "Skill filters").waitFor();

    await screen.getByRole("group", "Skill filters").getByRole("button", "My FSF").tap();

    await expect(
      screen.getByRole("group", "Skill filters").getByRole("button", "My FSF"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      screen.getByRole("group", "Skill filters").getByRole("button", "All"),
    ).toHaveAttribute("aria-pressed", "false");
  });

  test("shows an empty result for a search that matches nothing", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/skills`);
    await screen.getByRole("searchbox", "Search skills").waitFor();

    await screen.getByRole("searchbox", "Search skills").fill("zzqx-no-such-skill-4821");

    await expect(screen.getByText(/^No skills/)).toBeVisible();
  });
});
