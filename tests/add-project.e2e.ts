import { test, expect } from "e2e";
import { createFixtureRepo } from "./support/project.ts";

test.describe("add project", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/projects/add");
    await screen.getByRole("heading", "Add a project").waitFor();
  });

  test("offers existing folder, GitHub clone and new folder", async ({ screen }) => {
    await expect(screen.getByRole("tab", "Existing folder")).toBeVisible();
    await expect(screen.getByRole("tab", "Clone from GitHub")).toBeVisible();
    await expect(screen.getByRole("tab", "New folder")).toBeVisible();
  });

  test("names the project from the folder", async ({ screen }) => {
    const repo = createFixtureRepo();

    await screen.getByRole("textbox", "Folder path").fill(repo.dir);

    await expect(screen.getByRole("button", `Add ${repo.name}`)).toBeVisible();
  });

  test("registers an existing folder as a project", async ({ app, screen }) => {
    const repo = createFixtureRepo();
    await screen.getByRole("textbox", "Folder path").fill(repo.dir);

    await screen.getByRole("button", `Add ${repo.name}`).tap();
    await app.open("/workspace");

    await expect(screen.getByRole("link", new RegExp(repo.name)).first()).toBeVisible();
  });
});
