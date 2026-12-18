import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

test.describe("Luna bug bash: add-project, workflow and skill forms", () => {
  test("add-project rejects bad paths clearly and accepts a spaced Unicode fixture path", async ({
    app,
    screen,
    browser,
  }) => {
    const repo = createFixtureRepo("bb-proj-luna-add-");
    await app.open("/projects/add");
    await screen.getByRole("heading", "Add a project").waitFor();

    const path = screen.getByRole("textbox", "Folder path");
    await path.fill("");
    await expect(screen.getByRole("button", "Add project")).toBeDisabled();
    await path.fill("   ");
    await expect(screen.getByRole("button", "Add")).toBeDisabled();

    const invalidCases = [
      {
        value: "/bb-bash-folder-does-not-exist-47",
        message: "That folder does not exist. Check the path and try again.",
      },
      {
        value: repo.dir + "/README.md",
        message: "That path is not a directory.",
      },
      {
        value: `/${"x".repeat(300)}`,
        message: "That folder does not exist. Check the path and try again.",
      },
    ];
    for (const item of invalidCases) {
      await path.fill(item.value);
      const button = screen.getByRole("button", /^Add /);
      await button.tap();
      await expect(screen.getByText(/ENOENT|ENAMETOOLONG|realpath/)).toHaveCount(0);
      await expect(screen.getByText(item.message, { exact: true })).toBeVisible();
    }

    const unicodeRepo = createFixtureRepo("bb-proj-luna-项目-");
    await path.fill(`  ${unicodeRepo.dir}  `);
    await screen.getByRole("button", `Add ${unicodeRepo.name}`).tap();
    await screen.getByRole("heading", "What are you working on?").waitFor();
    await expect(browser).toHaveURL(/\/p\/[^/]+\/conversations/);
  });

  test("workflow search matrix, filters and unsaved editor behave consistently", async ({
    app,
    screen,
    browser,
  }) => {
    const projectId = await addProjectThroughUi(
      { app, screen, browser },
      createFixtureRepo("bb-proj-luna-workflows-"),
    );
    await app.open(`/p/${projectId}/workflows`);
    const explain = screen.getByRole("link", "Run Explain this codebase");
    await explain.waitFor();

    const search = screen.getByRole("searchbox", "Search workflows");
    for (const query of ["", "   ", "Explain", "x".repeat(300)]) {
      await search.fill(query);
      if (query === "x".repeat(300)) {
        await expect(screen.getByText("No workflows match this filter.")).toBeVisible();
      } else {
        await expect(explain).toBeVisible();
      }
    }
    for (const query of ["雪だるま", "!@#$%^&*()[]{}<>?"]) {
      await search.fill(query);
      await expect(screen.getByText("No workflows match this filter.")).toBeVisible();
    }
    await search.fill("");

    const filters = screen.getByRole("group", "Workflow filters");
    await filters.getByRole("button", "Built-in").tap();
    await expect(explain).toBeVisible();
    await filters.getByRole("button", "Yours").tap();
    await expect(screen.getByText("No workflows match this filter.")).toBeVisible();
    await filters.getByRole("button", "All").tap();
    await expect(explain).toBeVisible();

    await screen.getByRole("button", /New workflow/).tap();
    await expect(screen.getByRole("heading", "New workflow")).toBeVisible();
    await screen.getByRole("textbox", "Name").fill("unsaved workflow");
    await screen.getByRole("button", "Cancel").tap();
    await expect(screen.getByRole("heading", "New workflow")).toHaveCount(0);
    await expect(screen.getByText("unsaved workflow")).toHaveCount(0);
  });

  test("skill search matrix, filters and an unsaved new-skill form behave consistently", async ({
    app,
    screen,
    browser,
  }) => {
    const projectId = await addProjectThroughUi(
      { app, screen, browser },
      createFixtureRepo("bb-proj-luna-skills-"),
    );
    await app.open(`/p/${projectId}/skills`);
    await screen.getByRole("button", "New skill").tap();
    await screen.getByLabel("Name").fill("luna-search-probe");
    await screen.getByLabel("Description").fill("alpha query target");
    await screen.getByRole("button", "Save changes").tap();
    const card = screen.getByRole("button", /luna-search-probe/);
    await card.waitFor();

    const search = screen.getByRole("searchbox", "Search skills");
    for (const query of ["", "   ", "alpha"]) {
      await search.fill(query);
      await expect(card).toBeVisible();
    }
    for (const query of ["x".repeat(300), "雪だるま", "!@#$%^&*()[]{}<>?"]) {
      await search.fill(query);
      await expect(screen.getByText("No skills match this search.")).toBeVisible();
    }
    await search.fill("");

    const filters = screen.getByRole("group", "Skill filters");
    await filters.getByRole("button", "All").tap();
    await expect(card).toBeVisible();
    await filters.getByRole("button", "This project").tap();
    await expect(card).toBeVisible();
    await filters.getByRole("button", "My ADE").tap();
    await expect(screen.getByText("No skills match this search.")).toBeVisible();
    await filters.getByRole("button", "Found").tap();
    await expect(screen.getByText("No skills match this search.")).toBeVisible();

    await filters.getByRole("button", "All").tap();
    await screen.getByRole("button", "New skill").tap();
    await screen.getByRole("button", "Cancel").tap();
    await expect(card).toBeVisible();
    await expect(screen.getByRole("searchbox", "Search skills")).toHaveValue("");
  });
});
