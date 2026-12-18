import { test, expect } from "e2e";

test.describe("add project errors", { tags: ["bugbash"] }, () => {
  test("a nonexistent folder path does not show the raw ENOENT message", async ({
    app,
    screen,
  }) => {
    await app.open("/projects/add");
    await screen.getByRole("heading", "Add a project").waitFor();

    await screen.getByRole("textbox", "Folder path").fill("/nonexistent/path/doesnotexist");
    await screen.getByRole("button", "Add doesnotexist").tap();

    await expect(screen.getByText(/ENOENT|realpath/)).toHaveCount(0);
  });

  test("a 300-character path does not show a raw system error", async ({ app, screen }) => {
    await app.open("/projects/add");
    await screen.getByRole("heading", "Add a project").waitFor();

    const longPath = `/${"x".repeat(300)}`;
    await screen.getByRole("textbox", "Folder path").fill(longPath);
    await screen.getByRole("button", /^Add x+$/).tap();

    await expect(screen.getByText(/ENAMETOOLONG|ENOENT|realpath/)).toHaveCount(0);
  });

  test("an unknown change id shows a not-found message", async ({ app, screen }) => {
    await app.open("/workspace/customize/zzz");
    await screen.getByText(/This change is not here anymore/).waitFor();

    await expect(screen.getByText(/This change is not here anymore/)).toBeVisible();
  });
});
