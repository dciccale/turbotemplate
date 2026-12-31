import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CLI_BRAND } from "@turbotemplate/cli-contracts";
import { z } from "zod";
import { serviceUrlSchema } from "./network";

const storedConfigSchema = z.strictObject({
  apiUrl: serviceUrlSchema.optional(),
  authMode: z.enum(["oauth", "api_token"]).optional(),
  oauth: z
    .strictObject({
      issuer: serviceUrlSchema,
      clientId: z.string().min(1),
      resource: serviceUrlSchema,
    })
    .optional(),
});

export type StoredConfig = z.infer<typeof storedConfigSchema>;

export function envPrefix(): string {
  return CLI_BRAND.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
}

export function envVarName(suffix: string): string {
  const prefix = envPrefix();
  return /^[A-Z]/.test(prefix) ? `${prefix}_${suffix}` : `MCP_${suffix}`;
}

export function getEnv(suffix: string): string | undefined {
  return (
    process.env[`${envPrefix()}_${suffix}`] ?? process.env[`MCP_${suffix}`]
  );
}

export function getConfigPath(): string {
  const override = getEnv("CONFIG_PATH");
  if (override) return override;
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, CLI_BRAND, "config.json");
}

export async function readConfig(
  path = getConfigPath(),
): Promise<StoredConfig> {
  try {
    if (process.platform !== "win32") {
      const info = await stat(path);
      if ((info.mode & 0o077) !== 0) {
        throw new Error(
          `Config file ${path} has unsafe permissions. Run \`chmod 600 "${path}"\`.`,
        );
      }
    }
    const raw = await readFile(path, "utf8");
    return storedConfigSchema.parse(JSON.parse(raw));
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return {};
    }
    throw error;
  }
}

export async function writeConfig(
  config: StoredConfig,
  path = getConfigPath(),
): Promise<void> {
  const parsed = storedConfigSchema.parse(config);
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(parsed, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  if (process.platform !== "win32") {
    await chmod(tempPath, 0o600);
  }
  await rename(tempPath, path);
}

export async function clearConfig(path = getConfigPath()): Promise<void> {
  await rm(path, { force: true });
}
