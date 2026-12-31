import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CLI_BRAND, scopeSchema } from "@turbotemplate/cli-contracts";
import { z } from "zod";
import { getConfigPath } from "./config";
import { serviceUrlSchema } from "./network";

export interface SecretBackend {
  get(service: string, name: string): Promise<string | null>;
  set(service: string, name: string, value: string): Promise<void>;
  delete(service: string, name: string): Promise<void>;
}

const bunSecretBackend: SecretBackend = {
  async get(service, name) {
    return (await Bun.secrets.get({ service, name })) ?? null;
  },
  async set(service, name, value) {
    await Bun.secrets.set({ service, name, value });
  },
  async delete(service, name) {
    await Bun.secrets.delete({ service, name });
  },
};

export function createMemorySecretBackend(): SecretBackend {
  const map = new Map<string, string>();
  return {
    async get(service, name) {
      return map.get(`${service}:${name}`) ?? null;
    },
    async set(service, name, value) {
      map.set(`${service}:${name}`, value);
    },
    async delete(service, name) {
      map.delete(`${service}:${name}`);
    },
  };
}

export const savedOAuthSecretSchema = z.strictObject({
  apiUrl: serviceUrlSchema,
  issuer: serviceUrlSchema,
  clientId: z.string().min(1),
  resource: serviceUrlSchema,
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  scopes: z.array(scopeSchema),
});
export type SavedOAuthSecret = z.infer<typeof savedOAuthSecretSchema>;

async function secretSlotName(
  kind: "oauth" | "api_token",
  configPath: string,
  apiUrl: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${kind}|${configPath}|${apiUrl}`),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .slice(0, 32);
  return `${kind}-${hash}`;
}

export function createCredentialStore(
  options: { configPath?: string; backend?: SecretBackend } = {},
) {
  const configPath = options.configPath ?? getConfigPath();
  const backend = options.backend ?? bunSecretBackend;
  const service = `${CLI_BRAND}.cli`;
  const lockDir = join(dirname(configPath), ".cred-lock");

  async function withLock<T>(task: () => Promise<T>): Promise<T> {
    await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
    try {
      await mkdir(lockDir, { mode: 0o700 });
    } catch {
      throw new Error(
        `Another credential operation is in progress (${lockDir}). Wait a moment and retry.`,
      );
    }
    try {
      return await task();
    } finally {
      await rm(lockDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }

  return {
    withLock,
    async saveApiToken(apiUrl: string, token: string): Promise<void> {
      const normalized = serviceUrlSchema.parse(apiUrl);
      const name = await secretSlotName("api_token", configPath, normalized);
      await backend.set(service, name, token);
    },
    async readApiToken(apiUrl: string): Promise<string | null> {
      const normalized = serviceUrlSchema.parse(apiUrl);
      const name = await secretSlotName("api_token", configPath, normalized);
      return await backend.get(service, name);
    },
    async deleteApiToken(apiUrl: string): Promise<void> {
      const normalized = serviceUrlSchema.parse(apiUrl);
      const name = await secretSlotName("api_token", configPath, normalized);
      await backend.delete(service, name);
    },
    async saveOAuthSession(session: SavedOAuthSecret): Promise<void> {
      const parsed = savedOAuthSecretSchema.parse(session);
      const name = await secretSlotName("oauth", configPath, parsed.apiUrl);
      await backend.set(service, name, JSON.stringify(parsed));
    },
    async readOAuthSession(apiUrl: string): Promise<SavedOAuthSecret | null> {
      const normalized = serviceUrlSchema.parse(apiUrl);
      const name = await secretSlotName("oauth", configPath, normalized);
      const raw = await backend.get(service, name);
      if (!raw) return null;
      return savedOAuthSecretSchema.parse(JSON.parse(raw));
    },
    async deleteOAuthSession(apiUrl: string): Promise<void> {
      const normalized = serviceUrlSchema.parse(apiUrl);
      const name = await secretSlotName("oauth", configPath, normalized);
      await backend.delete(service, name);
    },
  };
}
