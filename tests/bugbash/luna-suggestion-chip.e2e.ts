import { test, expect } from "e2e";

test.describe("Luna suggestion chips", { tags: ["bugbash"] }, () => {
  test.beforeEach(async ({ app }) => {
    await app.open("/workspace/assistant");
  });

  const chip = "What changed while I was away?";
  const composerLabel = "Describe a change";

  test("the starter chip fills the composer when pressed", async ({ screen }) => {
    await screen.getByRole("heading", "Luna").waitFor();
    await screen.getByRole("button", chip).waitFor();

    await screen.getByRole("button", chip).tap();

    await expect(screen.getByRole("textbox", composerLabel)).toHaveValue(chip);
  });
});
