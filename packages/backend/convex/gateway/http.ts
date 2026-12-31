import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import {
  ALL_SCOPES,
  CONTRACT_VERSION,
  gatewayEnvelopeSchema,
  gatewayRequestSchema,
  getOperationAvailability,
  operationNames,
  operations,
  requiredScopesForAccess,
  scopeSchema,
} from "@turbotemplate/cli-contracts";
import type { HttpRouter } from "convex/server";
import { z } from "zod";
import { components, internal } from "../_generated/api";
import { type ActionCtx, httpAction } from "../_generated/server";
import {
  computeProposalDigest,
  OAUTH_ACCESS_PREFIX,
  OAUTH_REFRESH_PREFIX,
  PERSONAL_TOKEN_PREFIX,
  pkceS256Challenge,
  randomHex,
  sha256Hex,
} from "./crypto";
import {
  apiTokensEnabled,
  OAuthRedirectError,
  oauthBrokerConfig,
  validateAuthorizationParams,
} from "./policy";

const MAX_GATEWAY_REQUEST_BYTES = 16_384;
const MAX_GATEWAY_RESPONSE_BYTES = 1_048_576;
const MAX_OAUTH_FORM_BYTES = 8_192;

const rateLimiter = new RateLimiter(components.rateLimiter, {
  gatewayRead: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 60 },
  gatewayWrite: {
    kind: "token bucket",
    rate: 20,
    period: MINUTE,
    capacity: 20,
  },
  oauthAuthorize: {
    kind: "token bucket",
    rate: 60,
    period: MINUTE,
    capacity: 60,
  },
  oauthRegister: {
    kind: "token bucket",
    rate: 15,
    period: MINUTE,
    capacity: 15,
  },
  oauthToken: {
    kind: "token bucket",
    rate: 300,
    period: MINUTE,
    capacity: 300,
  },
});

const oauthHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Access-Control-Allow-Origin": "*",
};

const gatewayHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function oauthJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: oauthHeaders });
}

function oauthError(code: string, status = 400) {
  return oauthJson({ error: code }, status);
}

function gatewayJson(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...gatewayHeaders, ...extraHeaders },
  });
}

function gatewayError(
  requestId: string,
  code: string,
  message: string,
  status: number,
  extraHeaders?: Record<string, string>,
) {
  return gatewayJson(
    { ok: false, requestId, error: { code, message } },
    status,
    extraHeaders,
  );
}

function gatewaySuccess(requestId: string, data: unknown) {
  const payload = JSON.stringify({ ok: true, requestId, data });
  if (
    new TextEncoder().encode(payload).byteLength > MAX_GATEWAY_RESPONSE_BYTES
  ) {
    return gatewayError(
      requestId,
      "RESPONSE_TOO_LARGE",
      "Narrow the requested data.",
      413,
    );
  }
  return new Response(payload, { status: 200, headers: gatewayHeaders });
}

async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("BODY_TOO_LARGE");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

function uniqueParams(params: URLSearchParams): Record<string, string> {
  const keys = Array.from(params.keys());
  if (keys.length !== new Set(keys).size) {
    throw new Error("DUPLICATE_PARAM");
  }
  return Object.fromEntries(params);
}

async function readOAuthForm(
  request: Request,
): Promise<Record<string, string>> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (
    contentType !== "application/x-www-form-urlencoded" ||
    request.headers.has("authorization")
  ) {
    throw new Error("INVALID_FORM_REQUEST");
  }
  const text = await readBoundedText(request, MAX_OAUTH_FORM_BYTES);
  if (!text) throw new Error("EMPTY_BODY");
  return uniqueParams(new URLSearchParams(text));
}

function getBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice("Bearer ".length).trim();
  if (!token || token.length > 512 || /\s/.test(token)) return null;
  return token;
}

async function checkOAuthRate(
  ctx: ActionCtx,
  name: "oauthAuthorize" | "oauthRegister" | "oauthToken",
): Promise<Response | null> {
  const result = await rateLimiter.limit(ctx, name, { key: "global" });
  if (result.ok) return null;
  return new Response(JSON.stringify({ error: "temporarily_unavailable" }), {
    status: 429,
    headers: {
      ...oauthHeaders,
      "Retry-After": String(Math.max(1, Math.ceil(result.retryAfter / 1000))),
    },
  });
}

export const oauthMetadata = httpAction(async () => {
  try {
    const { issuer } = oauthBrokerConfig();
    return oauthJson({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      registration_endpoint: `${issuer}/oauth/register`,
      token_endpoint: `${issuer}/oauth/token`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [...ALL_SCOPES],
    });
  } catch {
    return oauthError("temporarily_unavailable", 503);
  }
});

export const oauthRegister = httpAction(async (ctx, request) => {
  try {
    oauthBrokerConfig();
  } catch {
    return oauthError("temporarily_unavailable", 503);
  }
  const throttled = await checkOAuthRate(ctx, "oauthRegister");
  if (throttled) return throttled;
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    return oauthError("invalid_client_metadata");
  }
  try {
    const body = await readBoundedText(request, MAX_OAUTH_FORM_BYTES);
    const registered = await ctx.runMutation(
      internal.gateway.oauth.registerClient,
      { metadataJson: body },
    );
    return registered
      ? oauthJson(registered, 201)
      : oauthError("invalid_client_metadata");
  } catch (error) {
    if (error instanceof Error && error.message === "BODY_TOO_LARGE") {
      return oauthError("invalid_client_metadata", 413);
    }
    return oauthError("invalid_client_metadata");
  }
});

export const oauthAuthorize = httpAction(async (ctx, request) => {
  let config: ReturnType<typeof oauthBrokerConfig>;
  try {
    config = oauthBrokerConfig();
  } catch {
    return oauthError("temporarily_unavailable", 503);
  }
  try {
    const throttled = await checkOAuthRate(ctx, "oauthAuthorize");
    if (throttled) return throttled;
    if (request.url.length > 8_192) return oauthError("invalid_request");
    const raw = uniqueParams(new URL(request.url).searchParams);
    if (raw.response_type !== "code") {
      return oauthError("unsupported_response_type");
    }
    const client = await ctx.runQuery(internal.gateway.oauth.getClient, {
      clientId: raw.client_id ?? "",
    });
    if (!client) return oauthError("invalid_request");
    const validated = validateAuthorizationParams(
      {
        clientId: raw.client_id,
        redirectUri: raw.redirect_uri,
        resource: raw.resource,
        scopes: raw.scope !== undefined ? raw.scope.split(/\s+/) : undefined,
        state: raw.state,
        codeChallenge: raw.code_challenge,
        codeChallengeMethod: raw.code_challenge_method,
      },
      client,
      config.resource,
    );
    const reference = randomHex(32);
    await ctx.runMutation(internal.gateway.oauth.createConnectionRequest, {
      request: reference,
      ...validated,
    });
    return new Response(null, {
      status: 302,
      headers: {
        ...oauthHeaders,
        Location: `${config.websiteOrigin}/app/connect?request=${reference}`,
      },
    });
  } catch (error) {
    if (error instanceof OAuthRedirectError) {
      const callback = new URL(error.redirectUri);
      callback.searchParams.set("error", error.oauthError);
      callback.searchParams.set("state", error.state);
      callback.searchParams.set("iss", config.issuer);
      return new Response(null, {
        status: 302,
        headers: {
          ...oauthHeaders,
          Location: callback.toString(),
        },
      });
    }
    return oauthError("invalid_request");
  }
});

const tokenExchangeSchema = z.object({
  grant_type: z.literal("authorization_code"),
  client_id: z.string().min(1).max(256),
  code: z.string().regex(/^[a-f0-9]{64}\.[a-f0-9]{64}$/),
  redirect_uri: z.string().min(1).max(2048),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  resource: z.string().min(1).max(2048).optional(),
});

const tokenRefreshSchema = z.object({
  grant_type: z.literal("refresh_token"),
  client_id: z.string().min(1).max(256),
  refresh_token: z.string().regex(/^mcp_refresh_[a-f0-9]{64}$/),
  resource: z.string().min(1).max(2048).optional(),
  scope: z
    .string()
    .transform((value) =>
      z
        .array(scopeSchema)
        .min(1)
        .max(ALL_SCOPES.length)
        .parse(value.split(/\s+/).filter(Boolean)),
    )
    .optional(),
});

export const oauthToken = httpAction(async (ctx, request) => {
  try {
    oauthBrokerConfig();
    const throttled = await checkOAuthRate(ctx, "oauthToken");
    if (throttled) return throttled;
    const raw = await readOAuthForm(request);
    if (raw.client_secret !== undefined) return oauthError("invalid_client");
    const client = await ctx.runQuery(internal.gateway.oauth.getClient, {
      clientId: raw.client_id ?? "",
    });
    if (!client) return oauthError("invalid_client");

    const access = `${OAUTH_ACCESS_PREFIX}${randomHex(32)}`;
    const refresh = `${OAUTH_REFRESH_PREFIX}${randomHex(32)}`;
    const hashes = {
      accessHash: await sha256Hex(access),
      refreshHash: await sha256Hex(refresh),
    };

    let issued: { expiresIn: number; scopes: string[] } | null = null;
    if (raw.grant_type === "authorization_code") {
      const parsed = tokenExchangeSchema.parse(raw);
      issued = await ctx.runMutation(internal.gateway.oauth.exchangeCode, {
        ...hashes,
        request: parsed.code.slice(0, 64),
        codeHash: await sha256Hex(parsed.code),
        clientId: parsed.client_id,
        redirectUri: parsed.redirect_uri,
        resource: parsed.resource,
        challenge: await pkceS256Challenge(parsed.code_verifier),
      });
    } else if (raw.grant_type === "refresh_token") {
      const parsed = tokenRefreshSchema.parse(raw);
      issued = await ctx.runMutation(
        internal.gateway.oauth.rotateRefreshToken,
        {
          ...hashes,
          hash: await sha256Hex(parsed.refresh_token),
          clientId: parsed.client_id,
          resource: parsed.resource,
          scopes: parsed.scope,
        },
      );
    } else {
      return oauthError("unsupported_grant_type");
    }

    if (!issued) return oauthError("invalid_grant");
    return oauthJson({
      access_token: access,
      token_type: "Bearer",
      expires_in: issued.expiresIn,
      refresh_token: refresh,
      scope: issued.scopes.join(" "),
    });
  } catch {
    return oauthError("invalid_request");
  }
});

export const oauthRevoke = httpAction(async (ctx, request) => {
  try {
    oauthBrokerConfig();
    const throttled = await checkOAuthRate(ctx, "oauthToken");
    if (throttled) return throttled;
    const raw = await readOAuthForm(request);
    if (raw.client_secret !== undefined) return oauthError("invalid_client");
    const client = await ctx.runQuery(internal.gateway.oauth.getClient, {
      clientId: raw.client_id ?? "",
    });
    if (!client) return oauthError("invalid_client");
    const parsed = z
      .object({
        client_id: z.string().min(1),
        token: z.string().min(1).max(2048),
      })
      .parse(raw);
    await ctx.runMutation(internal.gateway.oauth.revokeToken, {
      hash: await sha256Hex(parsed.token),
      clientId: parsed.client_id,
    });
    return new Response(null, { status: 200, headers: oauthHeaders });
  } catch {
    return oauthError("invalid_request");
  }
});

export const oauthPreflight = httpAction(
  async () =>
    new Response(null, {
      status: 204,
      headers: {
        ...oauthHeaders,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    }),
);

export const gatewayHandler = httpAction(async (ctx, request) => {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();
  const bearer = getBearerToken(request);
  if (!bearer) {
    return gatewayError(
      requestId,
      "AUTH_REQUIRED",
      "A valid Bearer token is required.",
      401,
    );
  }

  let authMechanism: "oauth" | "api_token";
  let principal: {
    credentialId: string;
    userId: string;
    displayName: string;
    scopes: (typeof ALL_SCOPES)[number][];
    expiresAt: number | null;
  } | null = null;

  if (bearer.startsWith(OAUTH_ACCESS_PREFIX)) {
    authMechanism = "oauth";
    let expectedResource: string;
    try {
      expectedResource = oauthBrokerConfig().resource;
    } catch {
      return gatewayError(
        requestId,
        "AUTH_REQUIRED",
        "OAuth gateway is not enabled.",
        401,
      );
    }
    const requestedResource =
      request.headers.get("x-mcp-resource") ?? undefined;
    if (requestedResource && requestedResource !== expectedResource) {
      return gatewayError(
        requestId,
        "AUTH_REQUIRED",
        "Resource audience mismatch.",
        401,
      );
    }
    const verified = await ctx.runQuery(
      internal.gateway.oauth.verifyAccessTokenHash,
      {
        tokenHash: await sha256Hex(bearer),
        resource: expectedResource,
        now: Date.now(),
      },
    );
    if (verified) {
      await ctx.runMutation(internal.gateway.oauth.markGrantUsed, {
        grantId: verified.grantId,
      });
      principal = verified;
    }
  } else if (bearer.startsWith(PERSONAL_TOKEN_PREFIX)) {
    authMechanism = "api_token";
    if (!apiTokensEnabled()) {
      return gatewayError(
        requestId,
        "AUTH_REQUIRED",
        "Personal API tokens are disabled.",
        401,
      );
    }
    const verified = await ctx.runQuery(internal.gateway.tokens.verifyByHash, {
      tokenHash: await sha256Hex(bearer),
      now: Date.now(),
    });
    if (verified) {
      await ctx.runMutation(internal.gateway.tokens.markUsed, {
        tokenId: verified.tokenId,
      });
      principal = verified;
    }
  } else {
    return gatewayError(
      requestId,
      "AUTH_REQUIRED",
      "Unsupported credential format.",
      401,
    );
  }

  if (!principal) {
    return gatewayError(
      requestId,
      "AUTH_REQUIRED",
      "Credential is invalid, expired, or revoked.",
      401,
    );
  }

  let operationLabel = "invalid";
  let response: Response | undefined;
  try {
    let rawBody: unknown;
    try {
      const text = await readBoundedText(request, MAX_GATEWAY_REQUEST_BYTES);
      rawBody = JSON.parse(text);
    } catch (error) {
      const tooLarge =
        error instanceof Error && error.message === "BODY_TOO_LARGE";
      response = gatewayError(
        requestId,
        tooLarge ? "REQUEST_TOO_LARGE" : "INVALID_INPUT",
        tooLarge ? "Request body exceeds 16 KiB." : "Invalid JSON body.",
        tooLarge ? 413 : 400,
      );
      return response;
    }

    const envelope = gatewayEnvelopeSchema.safeParse(rawBody);
    if (!envelope.success) {
      response = gatewayError(
        requestId,
        "INVALID_INPUT",
        "Invalid gateway operation envelope.",
        400,
      );
      return response;
    }
    if (!(envelope.data.operation in operations)) {
      response = gatewayError(
        requestId,
        "UNKNOWN_OPERATION",
        "Unknown gateway operation.",
        404,
      );
      return response;
    }

    const parsed = gatewayRequestSchema.safeParse(envelope.data);
    if (!parsed.success) {
      response = gatewayError(
        requestId,
        "INVALID_INPUT",
        "Invalid operation input.",
        400,
      );
      return response;
    }

    const body = parsed.data;
    operationLabel = body.operation;
    const op = operations[body.operation];
    const availability = getOperationAvailability(op.access, principal.scopes);
    if (!availability.enabled) {
      response = gatewayError(
        requestId,
        "SCOPE_REQUIRED",
        "Credential lacks the required scope for this operation.",
        403,
      );
      return response;
    }

    const rate = await rateLimiter.limit(
      ctx,
      op.risk.readOnly ? "gatewayRead" : "gatewayWrite",
      { key: `${principal.userId}:${principal.credentialId}` },
    );
    if (!rate.ok) {
      response = gatewayError(
        requestId,
        "RATE_LIMITED",
        "Request limit reached. Retry after the stated delay.",
        429,
        {
          "Retry-After": String(Math.max(1, Math.ceil(rate.retryAfter / 1000))),
        },
      );
      return response;
    }

    const diagnosticViewer = {
      id: principal.userId,
      name: principal.scopes.includes("read:profile")
        ? principal.displayName
        : null,
    };

    switch (body.operation) {
      case "viewer.get": {
        response = gatewaySuccess(
          requestId,
          operations["viewer.get"].output.parse(diagnosticViewer),
        );
        return response;
      }
      case "diagnostics.status": {
        const statusData = operations["diagnostics.status"].output.parse({
          contractVersion: CONTRACT_VERSION,
          viewer: diagnosticViewer,
          auth: {
            mechanism: authMechanism,
            expiresAt: principal.expiresAt,
            scopes: principal.scopes,
          },
          access:
            principal.scopes.length > 0
              ? { status: "ready" }
              : { status: "locked", reason: "missing_scope" },
          operations: operationNames.map((name) => ({
            name,
            availability: getOperationAvailability(
              operations[name].access,
              principal.scopes,
            ),
          })),
        });
        response = gatewaySuccess(requestId, statusData);
        return response;
      }
      case "profile.get": {
        const raw = await ctx.runQuery(internal.gateway.dispatch.readProfile, {
          userId: principal.userId,
          displayName: principal.displayName,
        });
        response = gatewaySuccess(
          requestId,
          operations["profile.get"].output.parse(JSON.parse(raw)),
        );
        return response;
      }
      case "profile.getCapabilities": {
        const capabilities = operations["profile.getCapabilities"].output.parse(
          {
            contractVersion: CONTRACT_VERSION,
            scopes: principal.scopes,
            operations: operationNames.map((name) => ({
              name,
              requiredScopes: requiredScopesForAccess(operations[name].access),
              readOnly: operations[name].risk.readOnly,
              destructive: operations[name].risk.destructive,
              availability: getOperationAvailability(
                operations[name].access,
                principal.scopes,
              ),
            })),
          },
        );
        response = gatewaySuccess(requestId, capabilities);
        return response;
      }
      case "items.list":
      case "items.get":
      case "items.summarize": {
        const result = await ctx.runQuery(internal.gateway.dispatch.readItems, {
          userId: principal.userId,
          operation: body.operation,
          inputJson: JSON.stringify(body.input),
        });
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations[body.operation].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      case "items.create": {
        const result = await ctx.runMutation(
          internal.gateway.dispatch.createItem,
          {
            userId: principal.userId,
            inputJson: JSON.stringify(body.input),
          },
        );
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations["items.create"].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      case "items.prepareChange": {
        const digest = await computeProposalDigest({
          userId: principal.userId,
          targetItemId: body.input.change.itemId,
          operationKind: body.input.change.kind,
          baseRevision: body.input.change.expectedRevision,
          requestJson: JSON.stringify(body.input.change),
        });
        const result = await ctx.runMutation(
          internal.gateway.proposals.prepareChange,
          {
            userId: principal.userId,
            credentialId: principal.credentialId,
            inputJson: JSON.stringify(body.input),
            approvalDigest: digest,
          },
        );
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations["items.prepareChange"].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      case "items.getProposal": {
        const result = await ctx.runQuery(
          internal.gateway.proposals.getProposal,
          {
            userId: principal.userId,
            inputJson: JSON.stringify(body.input),
          },
        );
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations["items.getProposal"].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      case "items.applyChange": {
        const result = await ctx.runMutation(
          internal.gateway.proposals.applyChange,
          {
            userId: principal.userId,
            inputJson: JSON.stringify(body.input),
          },
        );
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations["items.applyChange"].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      case "proposals.list": {
        const result = await ctx.runQuery(
          internal.gateway.proposals.listProposals,
          {
            userId: principal.userId,
            inputJson: JSON.stringify(body.input),
          },
        );
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations["proposals.list"].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      case "proposals.cancel": {
        const result = await ctx.runMutation(
          internal.gateway.proposals.cancelProposal,
          {
            userId: principal.userId,
            inputJson: JSON.stringify(body.input),
          },
        );
        response = result.ok
          ? gatewaySuccess(
              requestId,
              operations["proposals.cancel"].output.parse(
                JSON.parse(result.dataJson),
              ),
            )
          : gatewayError(requestId, result.code, result.message, result.status);
        return response;
      }
      default: {
        const exhaustive: never = body;
        response = gatewayError(
          requestId,
          "UNKNOWN_OPERATION",
          `Unhandled operation: ${String(exhaustive)}`,
          404,
        );
        return response;
      }
    }
  } finally {
    // Audit every authenticated gateway call without tokens, arguments, or payloads.
    await ctx
      .runMutation(internal.gateway.dispatch.recordAudit, {
        requestId,
        operation: operationLabel,
        authMechanism,
        status: response?.status ?? 500,
        durationMs: Math.max(0, Date.now() - startedAt),
      })
      .catch(() => undefined);
  }
});

export function registerGatewayRoutes(http: HttpRouter): void {
  http.route({
    path: "/.well-known/oauth-authorization-server",
    method: "GET",
    handler: oauthMetadata,
  });
  http.route({
    path: "/.well-known/oauth-authorization-server",
    method: "OPTIONS",
    handler: oauthPreflight,
  });
  http.route({
    path: "/oauth/register",
    method: "POST",
    handler: oauthRegister,
  });
  http.route({
    path: "/oauth/register",
    method: "OPTIONS",
    handler: oauthPreflight,
  });
  http.route({
    path: "/oauth/authorize",
    method: "GET",
    handler: oauthAuthorize,
  });
  http.route({
    path: "/oauth/token",
    method: "POST",
    handler: oauthToken,
  });
  http.route({
    path: "/oauth/token",
    method: "OPTIONS",
    handler: oauthPreflight,
  });
  http.route({
    path: "/oauth/revoke",
    method: "POST",
    handler: oauthRevoke,
  });
  http.route({
    path: "/oauth/revoke",
    method: "OPTIONS",
    handler: oauthPreflight,
  });
  http.route({
    path: "/gateway/v1",
    method: "POST",
    handler: gatewayHandler,
  });
}
