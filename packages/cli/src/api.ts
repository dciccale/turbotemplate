import type {
  OperationInput,
  OperationName,
  OperationOutput,
} from "@turbotemplate/cli-contracts";
import { envVarName, getConfigPath, getEnv, readConfig } from "./config";
import {
  createCredentialStore,
  type SavedOAuthSecret,
  type SecretBackend,
} from "./credential-store";
import { CliApiError, callGatewayDirect } from "./gateway-client";
import { serviceUrlSchema } from "./network";
import { refreshOAuthTokens } from "./oauth-flow";

export { CliApiError, callGatewayDirect } from "./gateway-client";

const REFRESH_MARGIN_MS = 60_000;

export type ClientOptions = {
  apiUrl?: string;
  accessToken?: string;
  resource?: string;
  signal?: AbortSignal;
  configPath?: string;
  secretBackend?: SecretBackend;
};

const pendingRefreshes = new Map<string, Promise<SavedOAuthSecret>>();

async function getValidOAuthSession(
  apiUrl: string,
  configPath: string,
  secretBackend?: SecretBackend,
  signal?: AbortSignal,
): Promise<SavedOAuthSecret> {
  const store = createCredentialStore({ configPath, backend: secretBackend });
  const existing = await store.readOAuthSession(apiUrl);
  if (!existing) {
    throw new CliApiError(
      "AUTH_REQUIRED",
      "Saved OAuth credentials are missing. Log in again.",
    );
  }
  if (existing.expiresAt - Date.now() > REFRESH_MARGIN_MS) {
    return existing;
  }
  const key = `${configPath}|${apiUrl}`;
  const inFlight = pendingRefreshes.get(key);
  if (inFlight) return await inFlight;

  const task = store
    .withLock(async () => {
      const current = await store.readOAuthSession(apiUrl);
      if (!current) {
        throw new CliApiError(
          "AUTH_REQUIRED",
          "Saved OAuth credentials are missing. Log in again.",
        );
      }
      if (current.expiresAt - Date.now() > REFRESH_MARGIN_MS) {
        return current;
      }
      const rotated = await refreshOAuthTokens(current, signal);
      await store.saveOAuthSession(rotated);
      return rotated;
    })
    .finally(() => {
      pendingRefreshes.delete(key);
    });

  pendingRefreshes.set(key, task);
  return await task;
}

export type ResolvedClientCredentials = {
  apiUrl: string;
  accessToken: string;
  resource?: string;
  source: "explicit" | "oauth" | "api_token";
  oauthClientId?: string;
};

export async function resolveClientCredentials(
  overrides: ClientOptions = {},
): Promise<ResolvedClientCredentials> {
  const configPath = overrides.configPath ?? getConfigPath();
  const config =
    overrides.apiUrl && overrides.accessToken
      ? {}
      : await readConfig(configPath);
  const rawApiUrl = overrides.apiUrl ?? getEnv("API_URL") ?? config.apiUrl;
  if (!rawApiUrl) {
    const primaryVar = envVarName("API_URL");
    const hint =
      primaryVar === "MCP_API_URL"
        ? "MCP_API_URL"
        : `${primaryVar} or MCP_API_URL`;
    throw new CliApiError(
      "CONFIG_REQUIRED",
      `Gateway API URL is missing. Pass --api-url or set ${hint}.`,
    );
  }
  const apiUrl = serviceUrlSchema.parse(rawApiUrl);
  const explicitToken = overrides.accessToken ?? getEnv("TOKEN");
  if (explicitToken) {
    return {
      apiUrl,
      accessToken: explicitToken.trim(),
      resource: overrides.resource,
      source: "explicit",
    };
  }
  if (config.authMode === "oauth") {
    if (config.apiUrl && serviceUrlSchema.parse(config.apiUrl) !== apiUrl) {
      throw new CliApiError(
        "CONFIG_MISMATCH",
        "API URL must match the saved OAuth login.",
      );
    }
    const session = await getValidOAuthSession(
      apiUrl,
      configPath,
      overrides.secretBackend,
      overrides.signal,
    );
    return {
      apiUrl,
      accessToken: session.accessToken,
      resource: overrides.resource ?? session.resource,
      source: "oauth",
      oauthClientId: session.clientId,
    };
  }
  if (config.authMode === "api_token") {
    if (config.apiUrl && serviceUrlSchema.parse(config.apiUrl) !== apiUrl) {
      throw new CliApiError(
        "CONFIG_MISMATCH",
        "API URL must match the saved API token login.",
      );
    }
    const store = createCredentialStore({
      configPath,
      backend: overrides.secretBackend,
    });
    const token = await store.readApiToken(apiUrl);
    if (!token) {
      throw new CliApiError(
        "AUTH_REQUIRED",
        "Saved API token is missing. Log out and log in again.",
      );
    }
    return {
      apiUrl,
      accessToken: token,
      resource: overrides.resource,
      source: "api_token",
    };
  }
  throw new CliApiError(
    "AUTH_REQUIRED",
    "Not authenticated. Run `login --browser` or `login --token-stdin` first.",
  );
}

export async function callOperation<N extends OperationName>(
  name: N,
  input: OperationInput<N>,
  options: ClientOptions = {},
): Promise<OperationOutput<N>> {
  const credentials = await resolveClientCredentials(options);
  return await callGatewayDirect(name, input, {
    ...credentials,
    signal: options.signal,
  });
}

export function getStatus(options: ClientOptions = {}) {
  return callOperation("diagnostics.status", {}, options);
}

export function getViewer(options: ClientOptions = {}) {
  return callOperation("viewer.get", {}, options);
}
