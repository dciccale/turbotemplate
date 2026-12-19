import { defineConfig } from "@playwright/test";

const baseURL = "http://localhost:3210";
export default defineConfig({
  testDir: "./browser",
  testMatch: "**/*.pw.ts",
  snapshotPathTemplate: "{testDir}/screenshots/{platform}/{arg}{ext}",
  expect: {
    toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: 0.001 },
  },
  outputDir: ".next/playwright",
  use: { baseURL, trace: "retain-on-failure" },
  webServer: {
    command: "bun run start -H localhost -p 3210",
    url: baseURL,
    reuseExistingServer: false,
  },
});
