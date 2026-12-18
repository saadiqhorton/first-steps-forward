import { test, expect } from "e2e";

test.describe("Luna", () => {
  test("shows the chat starter and composer", async ({ app, screen }) => {
    await app.open("/workspace/assistant");
    await screen.getByRole("heading", "Luna").waitFor();

    await expect(screen.getByText("What changed while I was away?")).toBeVisible();
    await expect(screen.getByRole("button", "Send")).toBeVisible();
    await expect(screen.getByRole("button", "New chat")).toBeVisible();
  });
});

test.describe("connectors", () => {
  test("shows the empty connector list", async ({ app, screen }) => {
    await app.open("/workspace/connectors");
    await screen.getByRole("heading", "Connectors").waitFor();

    await expect(screen.getByText(/No connectors yet/)).toBeVisible();
    await expect(screen.getByText("Custom connector")).toBeVisible();
  });
});

test.describe("customize ADE", () => {
  test("offers setup before customization exists", async ({ app, screen }) => {
    await app.open("/workspace/customize");
    await screen.getByRole("heading", "Make ADE work the way you do").waitFor();

    await expect(screen.getByRole("button", "Set up customization")).toBeVisible();
    await expect(screen.getByText("No changes yet.")).toBeVisible();
  });
});

test.describe("Luna settings", () => {
  test("shows dictation settings and device pairing", async ({ app, screen }) => {
    await app.open("/workspace/settings");
    await screen.getByRole("heading", "Luna settings").waitFor();

    await expect(screen.getByText("Dictation chime")).toBeVisible();
    await expect(screen.getByText("Devices")).toBeVisible();
  });
});
