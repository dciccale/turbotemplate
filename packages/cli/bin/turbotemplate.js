#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const distEntry = resolve(here, "../dist/cli.js");
const sourceEntry = resolve(here, "../src/main.ts");
const entry = existsSync(distEntry) ? distEntry : sourceEntry;

const result = spawnSync("bun", [entry, ...process.argv.slice(2)], {
  stdio: "inherit",
});

if (result.error) {
  console.error(`Failed to launch bun for ${entry}: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
