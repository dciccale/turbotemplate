import {
  CLI_BRAND,
  type CliScope,
  DEFAULT_OAUTH_SCOPES,
  scopeSchema,
} from "@turbotemplate/cli-contracts";
import { z } from "zod";
import type { SavedOAuthSecret } from "./credential-store";
import { CliApiError } from "./gateway-client";
import {
  gatewayFetch,
  readBoundedJson,
  releaseGatewayResponse,
  serviceUrlSchema,
} from "./network";

const oauthErrorBodySchema = z.object({
  error: z.string().min(1),
  error_description: z.string().optional(),
});

function toOAuthResponseError(
  context: string,
  status: number,
  body: unknown,
): Error {
  const parsed = oauthErrorBodySchema.safeParse(body);
  const errorCode = parsed.success ? parsed.data.error : undefined;
  const description = parsed.success
    ? parsed.data.error_description
    : undefined;

  if (errorCode === "invalid_scope" || errorCode === "insufficient_scope") {
    return new CliApiError(
      "SCOPE_REQUIRED",
      description ?? `${context}: requested scope was rejected (${errorCode}).`,
    );
  }
  if (
    errorCode === "invalid_grant" ||
    errorCode === "access_denied" ||
    errorCode === "invalid_client" ||
    errorCode === "unauthorized_client"
  ) {
    return new CliApiError(
      "AUTH_REQUIRED",
      description ?? `${context}: authentication rejected (${errorCode}).`,
    );
  }
  if (status === 401) {
    return new CliApiError(
      "AUTH_REQUIRED",
      description ?? `${context} failed with HTTP 401.`,
    );
  }
  if (status === 403) {
    return new CliApiError(
      "SCOPE_REQUIRED",
      description ?? `${context} failed with HTTP 403.`,
    );
  }
  return new Error(`${context} failed with HTTP ${status}.`);
}

async function readOAuthErrorBody(response: Response): Promise<unknown> {
  try {
    return await readBoundedJson(response);
  } catch {
    return undefined;
  }
}

const authServerMetadataSchema = z.object({
  issuer: serviceUrlSchema,
  authorization_endpoint: serviceUrlSchema,
  registration_endpoint: serviceUrlSchema.optional(),
  token_endpoint: serviceUrlSchema,
  revocation_endpoint: serviceUrlSchema.optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.literal("Bearer"),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1),
  scope: z.string().min(1),
});

function randomBase64Url(bytes = 32): string {
  const buffer = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buffer))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export async function discoverOAuthServer(
  issuer: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const normalizedIssuer = serviceUrlSchema.parse(issuer);
  const response = await gatewayFetch(
    `${normalizedIssuer}/.well-known/oauth-authorization-server`,
    { method: "GET", signal },
    { retryRead: true },
  );
  try {
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(
        `OAuth metadata discovery failed with HTTP ${response.status}.`,
      );
    }
    const metadata = authServerMetadataSchema.parse(
      await readBoundedJson(response, undefined, signal),
    );
    if (metadata.issuer !== normalizedIssuer) {
      throw new Error("OAuth metadata issuer mismatch.");
    }
    if (!metadata.code_challenge_methods_supported?.includes("S256")) {
      throw new Error("OAuth server does not advertise S256 PKCE.");
    }
    return metadata;
  } finally {
    releaseGatewayResponse(response);
  }
}

async function stopCallbackServerGracefully(
  server: ReturnType<typeof Bun.serve>,
): Promise<void> {
  let forceTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      server.stop(false),
      new Promise<void>((resolve) => {
        forceTimer = setTimeout(() => {
          void server.stop(true).finally(resolve);
        }, 500);
      }),
    ]);
  } finally {
    if (forceTimer) clearTimeout(forceTimer);
  }
}

export async function runBrowserOAuthLogin(options: {
  apiUrl: string;
  issuer: string;
  resource: string;
  clientId?: string;
  callbackPort?: number;
  scopes?: CliScope[];
  onAuthUrl: (url: string) => void;
  signal?: AbortSignal;
}): Promise<SavedOAuthSecret> {
  const apiUrl = serviceUrlSchema.parse(options.apiUrl);
  const issuer = serviceUrlSchema.parse(options.issuer);
  const resource = serviceUrlSchema.parse(options.resource);
  const callbackPort = options.callbackPort ?? 0;
  if (
    !Number.isInteger(callbackPort) ||
    callbackPort < 0 ||
    callbackPort > 65535
  ) {
    throw new Error(
      "OAuth callback port must be an integer between 1 and 65535.",
    );
  }
  const scopes =
    options.scopes && options.scopes.length > 0
      ? [...new Set(options.scopes)]
      : [...DEFAULT_OAUTH_SCOPES];

  if (options.signal?.aborted) {
    throw new Error("Browser login cancelled.");
  }

  const metadata = await discoverOAuthServer(issuer, options.signal);

  if (options.signal?.aborted) {
    throw new Error("Browser login cancelled.");
  }

  let resolveCallback: ((url: URL) => void) | undefined;
  let rejectCallback: ((error: Error) => void) | undefined;
  const callbackPromise = new Promise<URL>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  // Prevent unhandled rejections if cancellation fires before callbackPromise is awaited.
  callbackPromise.catch(() => undefined);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: callbackPort,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== "/callback") {
        return new Response("Not found", {
          status: 404,
          headers: { Connection: "close" },
        });
      }
      const hasError = Boolean(url.searchParams.get("error"));
      const html = hasError
        ? "<!doctype html><html><body><h1>Authorization cancelled</h1><p>No access was granted. You may close this tab and return to your terminal.</p></body></html>"
        : "<!doctype html><html><body><h1>Authentication complete</h1><p>You may close this tab and return to your terminal.</p></body></html>";
      resolveCallback?.(url);
      return new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "close",
        },
      });
    },
  });

  const onAbort = () => rejectCallback?.(new Error("Browser login cancelled."));
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const redirectUri = `http://127.0.0.1:${server.port}/callback`;
    let clientId = options.clientId;
    if (!clientId) {
      if (!metadata.registration_endpoint) {
        throw new Error(
          "OAuth server does not advertise dynamic client registration. Pass --client-id.",
        );
      }
      const regResponse = await gatewayFetch(
        metadata.registration_endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: `${CLI_BRAND} CLI`,
            redirect_uris: [redirectUri],
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            scope: scopes.join(" "),
          }),
          signal: options.signal,
        },
        { retryRead: false },
      );
      try {
        if (!regResponse.ok) {
          await regResponse.body?.cancel().catch(() => undefined);
          throw new Error(
            `Dynamic client registration failed with HTTP ${regResponse.status}.`,
          );
        }
        const regBody = z
          .object({ client_id: z.string().min(1) })
          .parse(await readBoundedJson(regResponse, undefined, options.signal));
        clientId = regBody.client_id;
      } finally {
        releaseGatewayResponse(regResponse);
      }
    }

    if (options.signal?.aborted) {
      throw new Error("Browser login cancelled.");
    }

    const state = randomBase64Url(24);
    const verifier = randomBase64Url(48);
    const challenge = await pkceChallenge(verifier);

    const authUrl = new URL(metadata.authorization_endpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("resource", resource);
    authUrl.searchParams.set("scope", scopes.join(" "));
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    options.onAuthUrl(authUrl.toString());

    const callbackUrl = await callbackPromise;
    if (callbackUrl.searchParams.get("state") !== state) {
      throw new Error("OAuth callback state mismatch.");
    }
    const callbackIss = callbackUrl.searchParams.get("iss");
    if (callbackIss && callbackIss !== issuer) {
      throw new Error("OAuth callback issuer mismatch.");
    }
    const callbackError = callbackUrl.searchParams.get("error");
    if (callbackError) {
      if (callbackError === "access_denied") {
        throw new CliApiError(
          "AUTH_REQUIRED",
          "OAuth authorization was denied.",
        );
      }
      if (callbackError === "invalid_scope") {
        throw new CliApiError(
          "SCOPE_REQUIRED",
          "Requested OAuth scope is not allowed.",
        );
      }
      throw new Error(`OAuth authorization failed: ${callbackError}`);
    }
    const code = callbackUrl.searchParams.get("code");
    if (!code) {
      throw new Error("OAuth callback is missing the authorization code.");
    }

    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource,
    });
    const tokenResponse = await gatewayFetch(
      metadata.token_endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenForm.toString(),
        signal: options.signal,
      },
      { retryRead: false },
    );
    let tokenBody: z.infer<typeof tokenResponseSchema>;
    try {
      if (!tokenResponse.ok) {
        throw toOAuthResponseError(
          "OAuth token exchange",
          tokenResponse.status,
          await readOAuthErrorBody(tokenResponse),
        );
      }
      tokenBody = tokenResponseSchema.parse(
        await readBoundedJson(tokenResponse),
      );
    } finally {
      releaseGatewayResponse(tokenResponse);
    }
    const grantedScopes = tokenBody.scope
      .split(/\s+/)
      .filter(Boolean)
      .map((scope) => scopeSchema.parse(scope));
    return {
      apiUrl,
      issuer,
      clientId,
      resource,
      accessToken: tokenBody.access_token,
      refreshToken: tokenBody.refresh_token,
      expiresAt: Date.now() + tokenBody.expires_in * 1000,
      scopes: grantedScopes,
    };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    await stopCallbackServerGracefully(server);
  }
}

export async function refreshOAuthTokens(
  session: SavedOAuthSecret,
  signal?: AbortSignal,
): Promise<SavedOAuthSecret> {
  const metadata = await discoverOAuthServer(session.issuer, signal);
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: session.clientId,
    refresh_token: session.refreshToken,
    resource: session.resource,
  });
  const response = await gatewayFetch(
    metadata.token_endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal,
    },
    { retryRead: false },
  );
  let body: z.infer<typeof tokenResponseSchema>;
  try {
    if (!response.ok) {
      throw toOAuthResponseError(
        "OAuth token refresh",
        response.status,
        await readOAuthErrorBody(response),
      );
    }
    body = tokenResponseSchema.parse(await readBoundedJson(response));
  } finally {
    releaseGatewayResponse(response);
  }
  const grantedScopes = body.scope
    .split(/\s+/)
    .filter(Boolean)
    .map((scope) => scopeSchema.parse(scope));
  return {
    ...session,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: Date.now() + body.expires_in * 1000,
    scopes: grantedScopes,
  };
}

export async function revokeOAuthSession(
  session: SavedOAuthSecret,
  signal?: AbortSignal,
): Promise<void> {
  const metadata = await discoverOAuthServer(session.issuer, signal);
  if (!metadata.revocation_endpoint) return;
  const form = new URLSearchParams({
    client_id: session.clientId,
    token: session.refreshToken,
  });
  const response = await gatewayFetch(
    metadata.revocation_endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal,
    },
    { retryRead: false },
  );
  try {
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) {
      throw new Error(`OAuth revocation failed with HTTP ${response.status}.`);
    }
  } finally {
    releaseGatewayResponse(response);
  }
}
