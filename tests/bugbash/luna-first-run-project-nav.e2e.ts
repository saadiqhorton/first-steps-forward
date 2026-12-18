import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo, removeAllProjects } from "../support/project.ts";

test("first-run path from home to a project ready for work", async ({ app, screen, browser }) => {
  await removeAllProjects({ app, browser });
  const repo = createFixtureRepo("luna-first-run-");

  await app.open("/");
  await screen.getByRole("heading", "A quieter place to build").waitFor();
  await expect(screen.getByText(/Everything stays on this machine/)).toBeVisible();

  await screen.getByRole("link", /Add your first project/).tap();
  await screen.getByRole("heading", "Add a project").waitFor();
  await screen.getByRole("textbox", "Folder path").fill(repo.dir);
  await screen.getByRole("button", `Add ${repo.name}`).tap();

  await screen.getByRole("heading", "What are you working on?").waitFor();
  await expect(screen.getByRole("button", "Send")).toBeVisible();
  await expect(screen.getByRole("button", "Attach files")).toBeVisible();
});

test("project identity, file contents and main sections agree across screens", async ({
  app,
  screen,
  browser,
}) => {
  const repo = createFixtureRepo("luna-project-nav-");
  const id = await addProjectThroughUi({ app, screen, browser }, repo);

  for (const [section, heading] of [
    ["conversations", "What are you working on?"],
    ["files", "Explorer"],
    ["workflows", "Workflows"],
    ["skills", "Skills"],
    ["processes", "ADE processes"],
  ] as const) {
    await app.open(`/p/${id}/${section}`);
    await screen.getByRole("heading", heading).waitFor();
    const page = await browser.evaluate((_: null) => document.body.innerText, null);

    if (section === "files") {
      await expect(screen.getByRole("treeitem", /^README.md/)).toBeVisible();
      await expect(screen.getByRole("treeitem", /^src/)).toBeVisible();
    }
    if (section === "workflows") {
      await expect(screen.getByRole("heading", "Explain this codebase")).toBeVisible();
    }
    if (section === "processes") await expect(screen.getByText("This app")).toBeVisible();
    if (section === "conversations") {
      await expect(screen.getByRole("button", "Send")).toBeVisible();
      await expect(screen.getByRole("button", "Attach files")).toBeVisible();
    }
    if (!page.includes(repo.name)) {
      throw new Error(`${section} screen lost the active project name ${repo.name}`);
    }
  }
});
