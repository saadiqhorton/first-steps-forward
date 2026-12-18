import { test, expect } from "e2e";
import { FAKE_REPLY, chooseFakeAgent, currentPath } from "../support/agent.ts";
import { addProjectThroughUi, createFixtureRepo } from "../support/project.ts";

/** Sends a prompt with the fake agent from a fresh fixture project and waits for its reply. */
async function sendWriteFileTurn(surface: Parameters<typeof addProjectThroughUi>[0]) {
  const { app, screen, browser } = surface;
  const projectId = await addProjectThroughUi(surface, createFixtureRepo());
  await app.open(`/p/${projectId}/conversations`);
  await screen.getByRole("heading", "What are you working on?").waitFor();
  await chooseFakeAgent(surface, "Describe a change");
  await screen.getByRole("textbox", "Describe a change").fill("[write-file] say hello");
  await screen.getByRole("button", "Send").tap();
  await screen.getByText(FAKE_REPLY).waitFor();
  return { projectId, sessionId: (await currentPath(surface)).split("/").at(-1) };
}

test.describe("diff and activity after a fake agent turn", () => {
  test("the Diff tab lists the file the fake agent wrote", async ({ app, screen, browser }) => {
    await sendWriteFileTurn({ app, screen, browser });

    await screen.getByRole("tab", "Diff").tap();
    await screen.getByRole("tab", "Diff", { selected: true }).waitFor();

    await expect(screen.getByText("fake-agent-output.txt")).toBeVisible();
  });

  test("the Activity tab shows the completed turn", async ({ app, screen, browser }) => {
    await sendWriteFileTurn({ app, screen, browser });

    await screen.getByRole("tab", "Activity").tap();
    await screen.getByRole("tab", "Activity", { selected: true }).waitFor();

    await expect(screen.getByText(FAKE_REPLY)).toBeVisible();
  });
});
