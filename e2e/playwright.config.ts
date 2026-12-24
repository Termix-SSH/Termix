import { defineConfig } from "playwright/test";
import { baseUrl } from "./lib/env.ts";

export default defineConfig({
  testDir: "./specs",
  outputDir: "./.run/results",
  globalSetup: "./setup.ts",
  // Files run next to each other, so each cleans up only what it made.
  workers: 4,
  timeout: 180_000,
  // A slow test host can fail a run once. Such a test is reported as flaky.
  retries: 1,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: baseUrl,
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    locale: "en-US",
    actionTimeout: 20_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
