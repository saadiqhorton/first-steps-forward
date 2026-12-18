import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "./support/project.ts";

test.describe("project screens", () => {
  test("starts a task from the conversations screen", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());

    await app.open(`/p/${id}/conversations`);

    await expect(screen.getByRole("heading", "What are you working on?")).toBeVisible();
    await expect(screen.getByRole("button", "Send")).toBeVisible();
    await expect(screen.getByRole("button", "Attach files")).toBeVisible();
  });

  test("lists the project's files in the explorer", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());

    await app.open(`/p/${id}/files`);

    await expect(screen.getByRole("heading", "Explorer")).toBeVisible();
    await expect(screen.getByRole("treeitem", /^README.md/)).toBeVisible();
  });

  test("shows the built-in workflows", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());

    await app.open(`/p/${id}/workflows`);

    await expect(screen.getByRole("heading", "Workflows")).toBeVisible();
    await expect(screen.getByRole("heading", "Explain this codebase")).toBeVisible();
  });

  test("filters workflows by search", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/workflows`);
    await screen.getByRole("heading", "Explain this codebase").waitFor();

    await screen.getByRole("searchbox", "Search workflows").fill("Accessibility");

    await expect(screen.getByRole("heading", "Accessibility pass")).toBeVisible();
    await expect(screen.getByRole("heading", "Explain this codebase")).toHaveCount(0);
  });

  test("shows the skills library with its filters", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());

    await app.open(`/p/${id}/skills`);

    await expect(screen.getByRole("heading", "Skills")).toBeVisible();
    await expect(screen.getByRole("button", "New skill")).toBeVisible();
    await expect(screen.getByRole("button", "This project")).toBeVisible();
  });

  test("lists ADE itself on the processes screen", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());

    await app.open(`/p/${id}/processes`);

    await expect(screen.getByRole("heading", "ADE processes")).toBeVisible();
    await expect(screen.getByText("This app")).toBeVisible();
  });

  test("reports an unknown project", async ({ app, screen }) => {
    await app.open("/p/does-not-exist/conversations");

    await expect(screen.getByRole("heading", "Project not found")).toBeVisible();
  });
});
