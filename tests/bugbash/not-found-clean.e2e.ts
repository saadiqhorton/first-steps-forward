import { test, expect } from "e2e";

test.describe("not found page", { tags: ["bugbash"] }, () => {
  test("an unknown URL renders the 404 page without browser errors", async ({
    app,
    screen,
    browser,
  }) => {
    await browser.addInitScript(() => {
      const errors: string[] = [];
      const original = console.error.bind(console);
      console.error = (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
        original(...args);
      };
      window.addEventListener("error", (event) => errors.push(`window error: ${event.message}`));
      window.addEventListener("unhandledrejection", (event) =>
        errors.push(`unhandled rejection: ${String(event.reason)}`),
      );
      (window as Window & { __e2eBrowserErrors?: string[] }).__e2eBrowserErrors = errors;
    });

    await app.open("/nope");
    await screen.getByText("Page not found").waitFor();

    await expect(screen.getByText("Page not found")).toBeVisible();
    const errors = await browser.evaluate(
      () => (window as Window & { __e2eBrowserErrors?: string[] }).__e2eBrowserErrors ?? [],
    );
    expect(errors).toEqual([]);
  });
});
