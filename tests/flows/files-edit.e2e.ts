import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

test.describe("project files editing", () => {
  test("creates a new file with content that persists after reopening", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", /^README\.md/).waitFor();

    await screen.getByRole("complementary").getByRole("button", "New file").tap();
    await screen.getByRole("textbox", "New file name").fill("notes.txt");
    await screen.getByRole("complementary").getByRole("button", "Create").tap();
    await screen.getByLabel("Edit notes.txt").fill("Remember the milestone");
    await screen.getByRole("button", "Save").tap();
    await screen.getByText("notes.txt saved to disk").waitFor();

    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", /^notes\.txt/).tap();

    await expect(screen.getByRole("treeitem", /^notes\.txt/)).toBeVisible();
    await expect(screen.getByLabel("Edit notes.txt")).toContainText("Remember the milestone");
  });

  test("saves an edited README and shows the new text after reloading", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", /^README\.md/).waitFor();
    await screen.getByRole("treeitem", /^README\.md/).tap();
    await screen.getByRole("group", "View mode").getByRole("button", "Source").tap();
    await screen.getByLabel("Edit README.md").waitFor();

    await screen.getByLabel("Edit README.md").fill("# Edited readme\n");
    await screen.getByRole("button", "Save").tap();
    await screen.getByText("README.md saved to disk").waitFor();

    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", /^README\.md/).tap();
    await screen.getByRole("group", "View mode").getByRole("button", "Source").tap();
    await screen.getByLabel("Edit README.md").waitFor();

    await expect(screen.getByLabel("Edit README.md")).toContainText("Edited readme");
  });

  test("deletes the second added file and keeps the first", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/files`);
    await screen.getByRole("treeitem", /^README\.md/).waitFor();
    for (const name of ["first.txt", "second.txt"]) {
      await screen.getByRole("complementary").getByRole("button", "New file").tap();
      await screen.getByRole("textbox", "New file name").fill(name);
      await screen.getByRole("complementary").getByRole("button", "Create").tap();
      await screen.getByLabel(`Edit ${name}`).waitFor();
    }
    await screen.getByRole("treeitem", /^second\.txt/).waitFor();

    await screen.getByRole("button", "Delete second.txt").tap();
    await screen.getByRole("button", "Delete").tap();
    await screen.getByRole("treeitem", /^first\.txt/).waitFor();

    await expect(screen.getByRole("treeitem", /^second\.txt/)).toHaveCount(0);
    await expect(screen.getByRole("treeitem", /^first\.txt/)).toBeVisible();
  });
});
