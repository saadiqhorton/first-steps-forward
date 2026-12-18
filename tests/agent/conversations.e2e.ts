import { test, expect } from "e2e";
import {
  FAKE_REPLY,
  chooseFakeAgent,
  currentPath,
  startFakeConversation,
} from "../support/agent.ts";

test.describe("agent conversations", () => {
  test("streams the fake agent's reply on the conversation screen", async ({
    app,
    screen,
    browser,
  }) => {
    const { projectId, sessionId } = await startFakeConversation({ app, screen, browser });
    await app.open(`/p/${projectId}/conversations/${sessionId}`);

    await expect(screen.getByText(FAKE_REPLY)).toBeVisible();
  });

  test("redirects /sessions/:id to the session's conversation", async ({
    app,
    screen,
    browser,
  }) => {
    const { projectId, sessionId } = await startFakeConversation({ app, screen, browser });
    await app.open(`/sessions/${sessionId}`);
    await screen.getByText(FAKE_REPLY).waitFor();

    expect(await currentPath({ browser })).toBe(`/p/${projectId}/conversations/${sessionId}`);
  });
});

test.describe("Luna threads", () => {
  test("opens a thread with the fake agent's reply", async ({ app, screen, browser }) => {
    await app.open("/workspace/assistant");
    await screen.getByRole("heading", "Luna").waitFor();
    await chooseFakeAgent({ screen }, "Describe a change");
    await screen.getByRole("textbox", "Describe a change").fill("say hello");
    await screen.getByRole("button", "Send").tap();
    await screen.getByText(FAKE_REPLY).waitFor();

    const threadId = (await currentPath({ browser })).split("/").at(-1);
    await app.open(`/workspace/assistant/${threadId}`);

    await expect(screen.getByText(FAKE_REPLY)).toBeVisible();
  });
});

test.describe("customize ADE changes", () => {
  test("opens a change started with the fake agent", async ({ app, screen, browser }) => {
    await app.open("/workspace/customize");
    await screen.getByRole("button", "Set up customization").tap();
    await screen.getByRole("textbox", "Describe a change").fill("Add a hello button");
    await screen.getByRole("button", "Send").tap();
    await screen.getByText(FAKE_REPLY).waitFor();

    const changeId = (await currentPath({ browser })).split("/").at(-1);
    await app.open(`/workspace/customize/${changeId}`);

    await expect(screen.getByText(FAKE_REPLY)).toBeVisible();
  });
});
