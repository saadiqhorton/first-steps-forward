import { test, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo, removeAllProjects } from "./support/project.ts";

type Browser = { evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R> };

// The redirects pick the last-used project from localStorage, and fall back to the first
// registered project. The server is shared by the run, so each project test sets that key
// to its own project instead of relying on which project happens to be first.
async function rememberLastProject(browser: Browser, id: string): Promise<void> {
  await browser.evaluate(
    ({ key, value }: { key: string; value: string }) => window.localStorage.setItem(key, value),
    { key: "ade-last-project", value: id },
  );
}

// The run's app keeps projects between tests, so the no-project tests clear them first.
test.describe("route redirects", () => {
  test("sends /agents to home when there are no projects", async ({ app, screen, browser }) => {
    await removeAllProjects({ app, browser });
    await app.open("/agents");

    await screen.getByRole("heading", "A quieter place to build").waitFor();

    await expect(browser).toHaveURL("/");
  });

  test("sends /history to home when there are no projects", async ({ app, screen, browser }) => {
    await removeAllProjects({ app, browser });
    await app.open("/history");

    await screen.getByRole("heading", "A quieter place to build").waitFor();

    await expect(browser).toHaveURL("/");
  });

  test("sends /processes to home when there are no projects", async ({ app, screen, browser }) => {
    await removeAllProjects({ app, browser });
    await app.open("/processes");

    await screen.getByRole("heading", "A quieter place to build").waitFor();

    await expect(browser).toHaveURL("/");
  });

  test("sends /tasks/new to home when there are no projects", async ({ app, screen, browser }) => {
    await removeAllProjects({ app, browser });
    await app.open("/tasks/new");

    await screen.getByRole("heading", "A quieter place to build").waitFor();

    await expect(browser).toHaveURL("/");
  });

  test("shows the ADE rail links on /", async ({ app, screen }) => {
    await app.open("/");

    await screen.getByRole("link", "Inbox").waitFor();

    await expect(screen.getByRole("link", "Inbox")).toBeVisible();
    await expect(screen.getByRole("link", "Connectors")).toBeVisible();
  });

  // Fails today on purpose: Shell.tsx strips ?dialog= with
  // router.history.replace(window.location.pathname) before the /agents redirect commits,
  // so the user lands back on a blank /agents instead of the project's conversations.
  test("sends /agents to the last-used project's conversations with the agents dialog open", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await rememberLastProject(browser, id);

    await app.open("/agents");

    await screen.getByRole("dialog", "Agents & accounts").waitFor();

    await expect(browser).toHaveURL(`/p/${id}/conversations`);
  });

  test("sends /history to the last-used project's completed conversations", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await rememberLastProject(browser, id);

    await app.open("/history");

    await screen.getByRole("heading", "What are you working on?").waitFor();

    await expect(browser).toHaveURL(`/p/${id}/conversations?completed=true`);
  });

  test("sends /processes to the last-used project's processes screen", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await rememberLastProject(browser, id);

    await app.open("/processes");

    await screen.getByRole("heading", "ADE processes").waitFor();

    await expect(browser).toHaveURL(`/p/${id}/processes`);
  });

  test("sends /tasks/new to the last-used project's conversations screen", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
    await rememberLastProject(browser, id);

    await app.open("/tasks/new");

    await screen.getByRole("heading", "What are you working on?").waitFor();

    await expect(browser).toHaveURL(`/p/${id}/conversations`);
  });

  test("opens the conversations screen for a bare /p/<id> route", async ({
    app,
    screen,
    browser,
  }) => {
    const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());

    await app.open(`/p/${id}`);

    await screen.getByRole("heading", "What are you working on?").waitFor();

    await expect(browser).toHaveURL(`/p/${id}/conversations`);
  });
});
