import { test as base, expect } from "e2e";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

/**
 * Starts the fixture's dev script. The route answers once the port accepts connections,
 * which can take longer than the default action timeout.
 */
async function startDevServer(
  request: { post(url: string, options?: { timeout?: number }): Promise<{ status: number }> },
  projectId: string,
) {
  const started = await request.post(`/api/projects/${projectId}/dev/start`, { timeout: 60_000 });
  expect(started.status).toBe(200);
}

/**
 * A project added through the UI, plus teardown that stops every process the test left
 * running, so no dev server outlives the test even when an assertion fails.
 */
const test = base.extend<{ projectId: string }>({
  projectId: [
    async ({ app, screen, browser, request }, use) => {
      const id = await addProjectThroughUi({ app, screen, browser }, createFixtureRepo());
      await use(id);
      // 404 means this test never started one, which is fine.
      await request.post(`/api/projects/${id}/dev/stop`, { timeout: 30_000 });
    },
    { auto: true },
  ],
});

test.describe("processes and terminal", () => {
  test("the project dev server shows as running in the Processes tab", async ({
    app,
    screen,
    request,
    projectId,
  }) => {
    await app.open(`/p/${projectId}/conversations`);
    await screen.getByRole("tablist", "Right panel").waitFor();
    // There is no UI control that starts the project's dev server, so this uses the same
    // route the agent's dev_server_start tool calls. It starts the fixture's dev script.
    await startDevServer(request, projectId);

    await screen.getByRole("tab", "Processes").tap();
    await screen.getByText("Running", { exact: true }).waitFor();

    await expect(screen.getByText("Running", { exact: true })).toBeVisible();
  });

  test("stopping the project dev server ends it", async ({ app, screen, request, projectId }) => {
    await app.open(`/p/${projectId}/conversations`);
    await screen.getByRole("tablist", "Right panel").waitFor();
    await startDevServer(request, projectId);
    await screen.getByRole("tab", "Processes").tap();
    await screen.getByText("Running", { exact: true }).waitFor();

    await screen.getByRole("button", "Stop", { exact: true }).tap();

    await expect(screen.getByRole("heading", "Nothing running yet")).toBeVisible();
    await expect
      .poll(async () => {
        const listed = (await (
          await request.get(`/api/projects/${projectId}/processes`)
        ).json()) as ProcessList;
        return listed.processes.map((item) => item.status);
      })
      .not.toContain("running");
  });

  test("a command typed in the Terminal tab prints its output", async ({
    app,
    screen,
    projectId,
  }) => {
    await app.open(`/p/${projectId}/conversations`);
    await screen.getByRole("tablist", "Right panel").waitFor();
    await screen.getByRole("tab", "Terminal").tap();
    const terminal = screen.getByLabel("Interactive host terminal");
    await terminal.waitFor();

    await terminal.tap();
    await terminal.pressSequentially("echo e2e-terminal-ok");
    await terminal.press("Enter");

    await expect(screen.getByText("e2e-terminal-ok", { exact: true })).toBeVisible();
  });
});
