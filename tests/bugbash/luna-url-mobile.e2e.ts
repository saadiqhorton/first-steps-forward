import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo, removeAllProjects } from "../support/project.ts";

test.describe("Luna URL and phone-width checks", () => {
  test("direct URLs show a useful page or redirect instead of going blank", async ({
    app,
    screen,
    browser,
  }) => {
    await removeAllProjects({ app, browser });
    const unknownPages = [
      "/nope",
      "/p/does-not-exist/files",
      "/p/x/conversations/y",
      "/sessions/abc",
    ];
    for (const url of unknownPages) {
      await app.open(url);
      const label =
        url === "/nope"
          ? "Page not found"
          : url.startsWith("/sessions/")
            ? "Session not found"
            : "Project not found";
      await screen.getByText(label).waitFor();
      await expect(screen.getByText(label)).toBeVisible();
    }

    await app.open("/workspace/assistant/zzz");
    await screen.getByRole("heading", "Luna").waitFor();
    await expect(screen.getByRole("heading", "Luna")).toBeVisible();

    await app.open("/workspace/customize/zzz");
    await screen.getByText(/This change is not here anymore/).waitFor();
    await expect(screen.getByText(/This change is not here anymore/)).toBeVisible();

    const redirects = ["/agents", "/history", "/processes", "/tasks/new"];
    for (const url of redirects) {
      await app.open(url);
      await screen.getByRole("heading", "A quieter place to build").waitFor();
      await expect(browser).toHaveURL("/");
    }
  });

  test("workspace and project screens fit a 390px viewport", async ({ app, screen, browser }) => {
    await browser.setViewport({ width: 390, height: 844 });
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    const pages = [
      "/workspace",
      `/p/${id}/conversations`,
      `/p/${id}/files`,
      `/p/${id}/workflows`,
      `/p/${id}/skills`,
      `/p/${id}/processes`,
      "/workspace/settings",
    ];

    for (const url of pages) {
      await app.open(url);
      const width = await browser.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      expect(
        width.content,
        `${url} should not create page-level horizontal overflow`,
      ).toBeLessThanOrEqual(width.viewport);
    }

    await app.open(`/p/${id}/conversations`);
    const showList = screen.getByRole("button", "Show conversation list");
    await showList.waitFor();
    await showList.tap();
    await screen.getByRole("button", "Hide conversation list").waitFor();
  });
});
