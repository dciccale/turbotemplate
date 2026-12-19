import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const baseURL = "http://localhost:3211";
export default defineConfig({
  testDir: "./browser",
  testMatch: "**/*.pw.ts",
  outputDir: ".next/playwright",
  preserveOutput: "never",
  timeout: 60000,
  expect: { timeout: 15000 },
  // The signed-in page can show personal details and billing information.
  use: { baseURL, trace: "off", screenshot: "off", video: "off" },
  webServer: {
    command: "bun run start -H localhost -p 3211",
    url: `${baseURL}/app/sign-in`,
    reuseExistingServer: false,
  },
});
