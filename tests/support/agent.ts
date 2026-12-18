import { addProjectThroughUi, createFixtureRepo } from "./project.ts";

type Locator = {
  tap(): Promise<unknown>;
  fill(value: string): Promise<unknown>;
  press(key: string): Promise<unknown>;
  waitFor(): Promise<unknown>;
};
type Surface = {
  app: { open(path: string): Promise<unknown> };
  screen: { getByRole(role: string, name?: string | RegExp): Locator };
  browser: { evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R> };
};

/** The reply the fake `opencode` (tests/support/fake-agent/bin/opencode) streams. */
export const FAKE_REPLY = "E2E fake agent: canned reply.";

/** The path the app is showing now. */
export const currentPath = ({ browser }: Pick<Surface, "browser">) =>
  browser.evaluate((_: null) => location.pathname, null);

/** Picks the fake OpenCode in the composer's agent picker, then closes the picker. */
export async function chooseFakeAgent({ screen }: Pick<Surface, "screen">, textbox: string) {
  await screen.getByRole("button", "Choose agent").tap();
  await screen.getByRole("dialog", "Agent picker").waitFor();
  await screen.getByRole("button", /^OpenCode \d/).tap();
  await screen.getByRole("textbox", textbox).press("Escape");
}

/**
 * Registers a fixture project, sends one message to the fake agent from the project's
 * conversations screen, waits for its reply, and returns the project and session ids.
 */
export async function startFakeConversation(surface: Surface) {
  const { app, screen, browser } = surface;
  const projectId = await addProjectThroughUi(surface, createFixtureRepo());
  await app.open(`/p/${projectId}/conversations`);
  await screen.getByRole("heading", "What are you working on?").waitFor();
  await chooseFakeAgent(surface, "Describe a change");
  await screen.getByRole("textbox", "Describe a change").fill("say hello");
  await screen.getByRole("button", "Send").tap();
  const deadline = Date.now() + 20_000;
  let sessionId: string | null = null;
  while (!sessionId && Date.now() < deadline) {
    const found = /^\/p\/[^/]+\/conversations\/([^/]+)$/.exec(await currentPath({ browser }));
    sessionId = found?.[1] ?? null;
    if (!sessionId) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!sessionId) throw new Error("Sending a message did not open a conversation");
  return { projectId, sessionId };
}
