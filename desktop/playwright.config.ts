import { defineConfig } from "@playwright/test";

// Electron e2e. Each test launches the built app (npm run build first) with its own
// HOME, userData and TMPDIR under the repo's test-tmp/ (see e2e/helpers.ts).
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/output",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
});
