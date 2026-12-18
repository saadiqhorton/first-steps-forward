import { writeFileSync } from "node:fs";
import path from "node:path";
import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

const addedLine = "Diff flow line";
const uncommittedHeading = "Uncommitted changes in this project";

test.describe("diff and uncommitted changes", () => {
  test("the uncommitted section lists a modified file and an untracked file", async ({
    app,
    screen,
    browser,
  }) => {
    const repo = createFixtureRepo();
    const id = await addProjectThroughUi({ app, screen, browser }, repo);
    writeFileSync(path.join(repo.dir, "README.md"), `# Fixture project\n${addedLine}\n`);
    writeFileSync(path.join(repo.dir, "notes.txt"), "An untracked file\n");
    await app.open(`/p/${id}/conversations`);
    // The server refreshes project git state on a 10 s tick, so the section can appear late.
    await screen.getByText(uncommittedHeading).waitFor({ timeout: 20_000 });

    await expect(screen.getByRole("listitem", "README.md")).toBeVisible();
    await expect(screen.getByRole("listitem", "notes.txt")).toBeVisible();
  });

  test("a clean project shows no uncommitted changes section", async ({ app, screen, browser }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/conversations`);
    await screen.getByRole("heading", "What are you working on?").waitFor();

    await expect(screen.getByText(uncommittedHeading)).toHaveCount(0);
  });
});
