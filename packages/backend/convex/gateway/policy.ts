import { type CliScope, scopeSchema } from "@turbotemplate/cli-contracts";
import { z } from "zod";
import { env } from "../_generated/server";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LOOPBACK_IP_HOSTS = new Set(["127.0.0.1", "[::1]"]);

export function parseServiceUrl(raw: string | undefined): URL {
  if (!raw) throw new Error("Missing service URL.");
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Service URL cannot include credentials, query, or hash.");
  }
  const isLoopback =
    url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !isLoopback) {
    throw new Error("Service URL must use HTTPS or loopback HTTP.");
  }
  return url;
}

export function isValidRedirectUri(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Matches an exact registered redirect URI or, per RFC 8252 Section 7.3,
 * allows an ephemeral port on an identical loopback IP redirect URI.
 */
export function matchesRegisteredRedirectUri(
  registeredUri: string,
  candidateUri: string,
): boolean {
  if (!isValidRedirectUri(candidateUri)) return false;
  if (registeredUri === candidateUri) return true;
  try {
    const registered = new URL(registeredUri);
    const candidate = new URL(candidateUri);
    if (
      registered.protocol !== "http:" ||
      candidate.protocol !== "http:" ||
      !LOOPBACK_IP_HOSTS.has(registered.hostname) ||
      registered.hostname !== candidate.hostname
    ) {
      return false;
    }
    return (
      registered.pathname === candidate.pathname &&
      registered.search === candidate.search
    );
  } catch {
    return false;
  }
}

export type RegisteredOAuthClient = {
  clientId: string;
  name: string;
  redirectUris: string[];
  scopes: CliScope[];
};

const staticClientSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  redirectUris: z.array(z.string().refine(isValidRedirectUri)).min(1).max(20),
  scopes: z.array(scopeSchema).min(1).max(scopeSchema.options.length),
});

export function configuredStaticOAuthClients(): RegisteredOAuthClient[] {
  const raw = env.MCP_OAUTH_CLIENTS;
  if (!raw) return [];
  const parsed = z.array(staticClientSchema).parse(JSON.parse(raw));
  return parsed.map((client) => ({
    clientId: client.id,
    name: client.name,
    redirectUris: client.redirectUris,
    scopes: [...new Set(client.scopes)],
  }));
}

export function oauthBrokerConfig(): {
  issuer: string;
  websiteOrigin: string;
  resource: string;
} {
  if (env.MCP_OAUTH_ENABLED !== "true") {
    throw new Error("OAuth broker is disabled.");
  }
  const issuer = parseServiceUrl(env.CONVEX_SITE_URL);
  const website = parseServiceUrl(env.MCP_OAUTH_WEBSITE_URL);
  const resource = parseServiceUrl(env.MCP_OAUTH_RESOURCE);
  if (issuer.pathname !== "/" || website.pathname !== "/") {
    throw new Error("Issuer and website URLs must be bare origins.");
  }
  return {
    issuer: issuer.origin,
    websiteOrigin: website.origin,
    resource: resource.href,
  };
}

export function apiTokensEnabled(): boolean {
  return env.MCP_API_TOKENS_ENABLED !== "false";
}

export class OAuthRedirectError extends Error {
  constructor(
    readonly oauthError: "invalid_scope",
    readonly redirectUri: string,
    readonly state: string,
    message: string,
  ) {
    super(message);
  }
}

export function parseUniqueScopes(raw: readonly string[]): CliScope[] {
  const parsed = raw.map((value) => scopeSchema.parse(value));
  const unique = [...new Set(parsed)];
  if (unique.length === 0) {
    throw new Error("At least one scope is required.");
  }
  return unique;
}

export function validateAuthorizationParams(
  raw: {
    clientId?: string;
    redirectUri?: string;
    resource?: string;
    scopes?: string[];
    state?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
  },
  client: RegisteredOAuthClient,
  expectedResource: string,
): {
  clientId: string;
  clientName: string;
  redirectUri: string;
  resource: string;
  scopes: CliScope[];
  state: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
} {
  if (!raw.clientId || raw.clientId !== client.clientId) {
    throw new Error("Unknown OAuth client.");
  }
  if (
    !raw.redirectUri ||
    !client.redirectUris.some((registered) =>
      matchesRegisteredRedirectUri(registered, raw.redirectUri ?? ""),
    )
  ) {
    throw new Error("Unregistered redirect URI.");
  }
  if (!raw.resource || raw.resource !== expectedResource) {
    throw new Error("Invalid OAuth resource.");
  }
  if (!raw.state || raw.state.length > 512) {
    throw new Error("Invalid state.");
  }
  if (
    raw.codeChallengeMethod !== "S256" ||
    !raw.codeChallenge ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(raw.codeChallenge)
  ) {
    throw new Error("S256 PKCE code challenge is required.");
  }
  let requested: CliScope[];
  if (raw.scopes !== undefined) {
    const cleaned = raw.scopes.filter(Boolean);
    const parsedScopes: CliScope[] = [];
    for (const value of cleaned) {
      const parsed = scopeSchema.safeParse(value);
      if (!parsed.success) {
        throw new OAuthRedirectError(
          "invalid_scope",
          raw.redirectUri,
          raw.state,
          "Requested scope is unknown.",
        );
      }
      parsedScopes.push(parsed.data);
    }
    requested = [...new Set(parsedScopes)];
    if (requested.length === 0) {
      throw new OAuthRedirectError(
        "invalid_scope",
        raw.redirectUri,
        raw.state,
        "At least one scope is required.",
      );
    }
  } else {
    requested = [...client.scopes];
  }
  if (requested.some((scope) => !client.scopes.includes(scope))) {
    throw new OAuthRedirectError(
      "invalid_scope",
      raw.redirectUri,
      raw.state,
      "Requested scope is not allowed for this client.",
    );
  }
  return {
    clientId: client.clientId,
    clientName: client.name,
    redirectUri: raw.redirectUri,
    resource: expectedResource,
    scopes: requested,
    state: raw.state,
    codeChallenge: raw.codeChallenge,
    codeChallengeMethod: "S256",
  };
}
