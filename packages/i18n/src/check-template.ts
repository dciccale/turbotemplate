import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { product } from "./index";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "i18n-template-"));

async function verifyVariant(
  label: string,
  flags: string[],
  expectations: { mcp: boolean; assistant: boolean },
  customName?: string,
) {
  const name = customName ?? `starter-${label}-${Date.now()}`;
  execFileSync("bash", [resolve(root, "bin/create.sh"), name, ...flags], {
    cwd: directory,
    stdio: "pipe",
  });
  const generated = join(directory, name);
  const manifest = JSON.parse(
    await readFile(join(generated, "packages/i18n/package.json"), "utf8"),
  );
  if (manifest.name !== `@${name}/i18n`) {
    throw new Error(`Generated package name was not replaced (${label})`);
  }
  const config = await readFile(
    join(generated, "packages/i18n/src/index.ts"),
    "utf8",
  );
  if (config.includes(product.name)) {
    throw new Error(
      `Generated locale configuration retains template branding (${label})`,
    );
  }
  if (existsSync(join(generated, "packages/cli")) !== expectations.mcp) {
    throw new Error(`Unexpected packages/cli presence for variant ${label}`);
  }
  if (
    existsSync(join(generated, "packages/backend/convex/assistant")) !==
    expectations.assistant
  ) {
    throw new Error(
      `Unexpected backend assistant presence for variant ${label}`,
    );
  }
  if (
    existsSync(join(generated, "bin/create.sh")) ||
    existsSync(join(generated, "packages/i18n/src/check-template.ts"))
  ) {
    throw new Error(
      `Template-only scaffolding files leaked into generated variant ${label}`,
    );
  }
  for (const rel of [
    "package.json",
    "packages/i18n/package.json",
    "turbo.json",
    ".github/workflows/validate.yml",
  ]) {
    const content = await readFile(join(generated, rel), "utf8");
    if (content.includes("check-template")) {
      throw new Error(
        `Generated ${rel} still references check-template (${label})`,
      );
    }
  }
  if (expectations.mcp) {
    for (const rel of [
      "docs/mcp-cli-guide.md",
      "packages/cli/src/api.ts",
      "packages/cli/src/main.ts",
    ]) {
      const content = await readFile(join(generated, rel), "utf8");
      if (content.includes("TURBOTEMPLATE_")) {
        throw new Error(
          `Generated ${rel} retains hardcoded TURBOTEMPLATE_ env var (${label})`,
        );
      }
    }
  }
  for (const task of ["lint", "check-i18n", "check-types", "test"]) {
    execFileSync("bun", ["run", task], { cwd: generated, stdio: "inherit" });
  }
  console.info(`Generated project (${label}) passed validation: ${generated}`);
}

async function verifyDotPreservesExistingFiles() {
  const existingDir = join(directory, `starter-dot-${Date.now()}`);
  const customFile = join(
    existingDir,
    "packages/backend/convex/domain/keep-me.ts",
  );
  // Deliberately unformatted so any stray formatting pass over the destination is caught.
  const originalContent = "export const kept=true\n";
  await mkdir(join(existingDir, "packages/backend/convex/domain"), {
    recursive: true,
  });
  await writeFile(customFile, originalContent, "utf8");

  execFileSync("bash", [resolve(root, "bin/create.sh"), "."], {
    cwd: existingDir,
    stdio: "pipe",
  });
  const preserved = await readFile(customFile, "utf8");
  if (preserved !== originalContent) {
    throw new Error(
      `create.sh . modified pre-existing file (got ${JSON.stringify(preserved)})`,
    );
  }
  console.info(`Generated project (dot-in-place) preserved existing files.`);
}

try {
  await verifyVariant("lean", [], { mcp: false, assistant: false });
  await verifyVariant(
    "mcp",
    ["--with-mcp"],
    { mcp: true, assistant: false },
    `2_starter_mcp_${Date.now()}`,
  );
  await verifyVariant("assistant", ["--with-assistant"], {
    mcp: false,
    assistant: true,
  });
  await verifyVariant("all", ["--all"], { mcp: true, assistant: true });
  await verifyDotPreservesExistingFiles();
} finally {
  await rm(directory, { recursive: true, force: true });
}
