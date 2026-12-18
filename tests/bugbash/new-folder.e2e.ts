import { test, expect } from "e2e";
import { createFixtureRepo } from "../support/project.ts";

test.describe("add project new folder", { tags: ["bugbash"] }, () => {
  test("new folder creates the folder and confirms it", async ({ app, screen, browser }) => {
    const repo = createFixtureRepo();
    const folder = `e2e-new-${Date.now()}`;
    await app.open("/projects/add");
    await screen.getByRole("heading", "Add a project").waitFor();

    await screen.getByRole("tab", "New folder").tap();
    await screen.getByRole("textbox", "Create in").fill(repo.dir);
    await screen.getByRole("textbox", "Folder name").fill(folder);
    await screen.getByRole("button", `Create ${folder}`).tap();

    await expect(browser).toHaveURL(/\/p\/[^/]+/);
  });
});
