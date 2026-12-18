import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Creates a small git repo under the repo's gitignored test-tmp/ (never the system tmp)
 * for a test to register as a project. Each call returns a fresh folder, so tests own
 * their starting state.
 */
export function createFixtureRepo(prefix = "e2e-proj-"): { dir: string; name: string } {
  const base = path.resolve(import.meta.dirname, "..", "..", "test-tmp");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, prefix));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "README.md"), "# Fixture project\n");
  writeFileSync(path.join(dir, "src", "index.ts"), "export const answer = 42;\n");
  writeFileSync(
    path.join(dir, "dev.js"),
    [
      "const args = process.argv.slice(2);",
      'const flag = args.indexOf("--port");',
      "const port = Number(flag >= 0 ? args[flag + 1] : process.env.PORT);",
      'require("node:http").createServer((_, res) => res.end("fixture dev server")).listen(port, "127.0.0.1");',
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "fixture", scripts: { dev: "node dev.js" } }),
  );
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=e2e@example.test", "-c", "user.name=e2e", ...args], {
      cwd: dir,
      stdio: "ignore",
    });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return { dir, name: path.basename(dir) };
}

type Locator = {
  tap(): Promise<unknown>;
  fill(value: string): Promise<unknown>;
  waitFor(): Promise<unknown>;
};
type Surface = {
  app: { open(path: string): Promise<unknown> };
  screen: { getByRole(role: string, name?: string): Locator };
  browser: { evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R> };
};

/**
 * Registers a fixture repo through the real "Add project > Existing folder" screen and
 * returns the new project's id. Adding stays on the form, so the id is read from the
 * project's link on the workspace home.
 */
export async function addProjectThroughUi(
  { app, screen, browser }: Surface,
  repo: { dir: string; name: string },
): Promise<string> {
  await app.open("/projects/add");
  await screen.getByRole("textbox", "Folder path").fill(repo.dir);
  await screen.getByRole("button", `Add ${repo.name}`).tap();
  await app.open("/workspace");
  const deadline = Date.now() + 20_000;
  let id: string | null = null;
  while (!id && Date.now() < deadline) {
    id = await browser.evaluate((name: string) => {
      const link = [...document.querySelectorAll("a")].find(
        (a) => /^\/p\//.test(a.getAttribute("href") ?? "") && a.textContent?.includes(name),
      );
      return link?.getAttribute("href")?.split("/")[2] ?? null;
    }, repo.name);
    if (!id) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!id) throw new Error(`Project ${repo.name} was added but has no link on the workspace home`);
  return id;
}

/**
 * Removes every project from the run's app, through its own API. The run's HOME is a
 * throwaway, and each test registers its own project, so this gives a test the empty
 * first-run state without depending on which tests ran before it.
 */
export async function removeAllProjects({
  app,
  browser,
}: Pick<Surface, "app" | "browser">): Promise<void> {
  await app.open("/workspace");
  await browser.evaluate(async (_: null) => {
    const boot = (await (await fetch("/api/bootstrap")).json()) as { projects?: { id: string }[] };
    for (const project of boot.projects ?? []) {
      await fetch(`/api/projects/${project.id}/remove`, { method: "POST" });
    }
  }, null);
}
