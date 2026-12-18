import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

test.describe("conversations empty state", { tags: ["bugbash"] }, () => {
  test("the empty conversations list does not say no conversations match", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await app.open(`/p/${id}/conversations`);
    await screen.getByRole("heading", "What are you working on?").waitFor();

    await expect(screen.getByText("No conversations match.")).toHaveCount(0);
  });
});
