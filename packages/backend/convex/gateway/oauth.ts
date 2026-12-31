import {
  ALL_SCOPES,
  type CliScope,
  scopeSchema,
} from "@turbotemplate/cli-contracts";
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { internal } from "../_generated/api";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "../_generated/server";
import { randomHex, sha256Hex } from "./crypto";
import {
  configuredStaticOAuthClients,
  isValidRedirectUri,
  oauthBrokerConfig,
  type RegisteredOAuthClient,
} from "./policy";
import { gatewayScopeValidator } from "./schema";

const CONNECTION_REQUEST_TTL_MS = 10 * 60 * 1000;
const AUTH_CODE_TTL_MS = 60 * 1000;
const ACCESS_TOKEN_TTL_SECONDS = 10 * 60;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_GRANTS_PER_USER = 25;
const MAX_TOKENS_PER_GRANT = 100;

const dcrMetadataSchema = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z
    .array(z.string().min(1).max(2048).refine(isValidRedirectUri))
    .min(1)
    .max(10),
  token_endpoint_auth_method: z.literal("none").optional().default("none"),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .optional(),
  response_types: z.array(z.literal("code")).optional(),
  scope: z.string().max(512).optional(),
});

export const registerClient = internalMutation({
  args: { metadataJson: v.string() },
  returns: v.union(
    v.object({
      client_id: v.string(),
      client_name: v.string(),
      redirect_uris: v.array(v.string()),
      token_endpoint_auth_method: v.literal("none"),
      grant_types: v.array(v.string()),
      response_types: v.array(v.string()),
      scope: v.string(),
      client_id_issued_at: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const parsed = dcrMetadataSchema.safeParse(JSON.parse(args.metadataJson));
    if (!parsed.success) return null;
    const requestedScopes: CliScope[] = parsed.data.scope
      ? [
          ...new Set(
            parsed.data.scope
              .split(/\s+/)
              .filter(Boolean)
              .map((scope) => scopeSchema.parse(scope)),
          ),
        ]
      : [...ALL_SCOPES];
    if (requestedScopes.length === 0) return null;

    const clientId = `dcr_${randomHex(16)}`;
    const name = parsed.data.client_name ?? "MCP Client";
    const now = Date.now();
    await ctx.db.insert("gatewayOauthClients", {
      clientId,
      name,
      redirectUris: [...new Set(parsed.data.redirect_uris)],
      scopes: requestedScopes,
      createdAt: now,
      disabled: false,
    });
    return {
      client_id: clientId,
      client_name: name,
      redirect_uris: [...new Set(parsed.data.redirect_uris)],
      token_endpoint_auth_method: "none" as const,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: requestedScopes.join(" "),
      client_id_issued_at: Math.floor(now / 1000),
    };
  },
});

export const getClient = internalQuery({
  args: { clientId: v.string() },
  returns: v.union(
    v.object({
      clientId: v.string(),
      name: v.string(),
      redirectUris: v.array(v.string()),
      scopes: v.array(gatewayScopeValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, args): Promise<RegisteredOAuthClient | null> => {
    const staticClient = configuredStaticOAuthClients().find(
      (client) => client.clientId === args.clientId,
    );
    if (staticClient) return staticClient;
    const record = await ctx.db
      .query("gatewayOauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .unique();
    if (!record || record.disabled) return null;
    return {
      clientId: record.clientId,
      name: record.name,
      redirectUris: record.redirectUris,
      scopes: record.scopes,
    };
  },
});

export const createConnectionRequest = internalMutation({
  args: {
    request: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    redirectUri: v.string(),
    resource: v.string(),
    scopes: v.array(gatewayScopeValidator),
    state: v.string(),
    codeChallenge: v.string(),
    codeChallengeMethod: v.literal("S256"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    // Clean a bounded batch of expired requests.
    const expired = await ctx.db
      .query("gatewayOauthRequests")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(25);
    for (const row of expired) {
      await ctx.db.delete("gatewayOauthRequests", row._id);
    }
    await ctx.db.insert("gatewayOauthRequests", {
      ...args,
      status: "pending",
      expiresAt: now + CONNECTION_REQUEST_TTL_MS,
    });
    return null;
  },
});

export const reviewConnection = mutation({
  args: { request: v.string() },
  returns: v.union(
    v.object({
      clientId: v.string(),
      clientName: v.string(),
      redirectUri: v.string(),
      resource: v.string(),
      scopes: v.array(gatewayScopeValidator),
      expiresAt: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED" });
    const record = await ctx.db
      .query("gatewayOauthRequests")
      .withIndex("by_request", (q) => q.eq("request", args.request))
      .unique();
    if (record?.status !== "pending" || record.expiresAt <= Date.now()) {
      return null;
    }
    if (record.ownerUserId && record.ownerUserId !== identity.subject) {
      return null;
    }
    if (!record.ownerUserId) {
      await ctx.db.patch("gatewayOauthRequests", record._id, {
        ownerUserId: identity.subject,
        ownerDisplayName: identity.name ?? identity.email ?? undefined,
      });
    }
    return {
      clientId: record.clientId,
      clientName: record.clientName,
      redirectUri: record.redirectUri,
      resource: record.resource,
      scopes: record.scopes,
      expiresAt: record.expiresAt,
    };
  },
});

export const commitDecision = internalMutation({
  args: {
    request: v.string(),
    userId: v.string(),
    userDisplayName: v.optional(v.string()),
    decision: v.union(
      v.object({
        kind: v.literal("approve"),
        scopes: v.array(gatewayScopeValidator),
        codeHash: v.string(),
      }),
      v.object({ kind: v.literal("deny") }),
    ),
  },
  returns: v.union(
    v.object({
      status: v.literal("approved"),
      redirectUri: v.string(),
      state: v.string(),
    }),
    v.object({
      status: v.literal("denied"),
      redirectUri: v.string(),
      state: v.string(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const record = await ctx.db
      .query("gatewayOauthRequests")
      .withIndex("by_request", (q) => q.eq("request", args.request))
      .unique();
    if (
      record?.status !== "pending" ||
      record.expiresAt <= now ||
      (record.ownerUserId && record.ownerUserId !== args.userId)
    ) {
      return null;
    }

    if (args.decision.kind === "deny") {
      await ctx.db.patch("gatewayOauthRequests", record._id, {
        ownerUserId: args.userId,
        status: "denied",
      });
      return {
        status: "denied" as const,
        redirectUri: record.redirectUri,
        state: record.state,
      };
    }

    const approvedScopes = [...new Set(args.decision.scopes)];
    if (
      approvedScopes.length === 0 ||
      approvedScopes.some((scope) => !record.scopes.includes(scope))
    ) {
      return null;
    }

    const existingGrant = await ctx.db
      .query("gatewayOauthGrants")
      .withIndex("by_userId_and_clientId_and_resource", (q) =>
        q
          .eq("userId", args.userId)
          .eq("clientId", record.clientId)
          .eq("resource", record.resource),
      )
      .unique();

    let grantId = existingGrant?._id;
    let generation = 1;
    if (!existingGrant?.active) {
      const activeGrants = await ctx.db
        .query("gatewayOauthGrants")
        .withIndex("by_userId_and_active", (q) =>
          q.eq("userId", args.userId).eq("active", true),
        )
        .take(MAX_GRANTS_PER_USER);
      if (activeGrants.length >= MAX_GRANTS_PER_USER) {
        return null;
      }
    }
    if (!existingGrant) {
      grantId = await ctx.db.insert("gatewayOauthGrants", {
        userId: args.userId,
        userDisplayName: args.userDisplayName,
        clientId: record.clientId,
        clientName: record.clientName,
        resource: record.resource,
        scopes: approvedScopes,
        generation: 1,
        active: true,
        createdAt: now,
      });
    } else {
      generation = existingGrant.generation + 1;
      await ctx.db.patch("gatewayOauthGrants", existingGrant._id, {
        userDisplayName: args.userDisplayName ?? existingGrant.userDisplayName,
        clientName: record.clientName,
        scopes: approvedScopes,
        generation,
        active: true,
        revokedAt: undefined,
      });
      // Retire usable tokens from previous generations for this grant.
      const priorTokens = await ctx.db
        .query("gatewayOauthTokens")
        .withIndex("by_grantId_and_usable", (q) =>
          q.eq("grantId", existingGrant._id).eq("usable", true),
        )
        .take(MAX_TOKENS_PER_GRANT + 20);
      for (const prior of priorTokens) {
        await ctx.db.delete("gatewayOauthTokens", prior._id);
      }
    }

    if (!grantId) return null;

    await ctx.db.patch("gatewayOauthRequests", record._id, {
      ownerUserId: args.userId,
      ownerDisplayName: args.userDisplayName,
      status: "approved",
      approvedScopes,
      expiresAt: now + AUTH_CODE_TTL_MS,
      exchange: {
        kind: "ready",
        codeHash: args.decision.codeHash,
        grantId,
        generation,
      },
    });

    return {
      status: "approved" as const,
      redirectUri: record.redirectUri,
      state: record.state,
    };
  },
});

export const decideConnection = action({
  args: {
    request: v.string(),
    decision: v.union(
      v.object({
        kind: v.literal("approve"),
        scopes: v.array(gatewayScopeValidator),
      }),
      v.object({ kind: v.literal("deny") }),
    ),
  },
  returns: v.object({ redirectUrl: v.string() }),
  handler: async (ctx, args): Promise<{ redirectUrl: string }> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED" });
    const { issuer } = oauthBrokerConfig();

    const rawCode =
      args.decision.kind === "approve"
        ? `${args.request}.${randomHex(32)}`
        : null;
    const result = await ctx.runMutation(
      internal.gateway.oauth.commitDecision,
      {
        request: args.request,
        userId: identity.subject,
        userDisplayName: identity.name ?? identity.email ?? undefined,
        decision:
          args.decision.kind === "approve" && rawCode
            ? {
                kind: "approve",
                scopes: args.decision.scopes,
                codeHash: await sha256Hex(rawCode),
              }
            : { kind: "deny" },
      },
    );
    if (!result) {
      throw new ConvexError({
        code: "INVALID_CONNECTION_REQUEST",
        message: "Connection request is unavailable or expired.",
      });
    }

    const callback = new URL(result.redirectUri);
    callback.searchParams.set("state", result.state);
    callback.searchParams.set("iss", issuer);
    if (result.status === "approved" && rawCode) {
      callback.searchParams.set("code", rawCode);
    } else {
      callback.searchParams.set("error", "access_denied");
    }
    return { redirectUrl: callback.toString() };
  },
});

export const exchangeCode = internalMutation({
  args: {
    request: v.string(),
    codeHash: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    resource: v.optional(v.string()),
    challenge: v.string(),
    accessHash: v.string(),
    refreshHash: v.string(),
  },
  returns: v.union(
    v.object({
      expiresIn: v.number(),
      scopes: v.array(gatewayScopeValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const record = await ctx.db
      .query("gatewayOauthRequests")
      .withIndex("by_request", (q) => q.eq("request", args.request))
      .unique();
    if (
      record?.status !== "approved" ||
      record.expiresAt <= now ||
      record.clientId !== args.clientId ||
      record.redirectUri !== args.redirectUri ||
      record.codeChallenge !== args.challenge ||
      (args.resource !== undefined && args.resource !== record.resource) ||
      record.exchange?.kind !== "ready" ||
      record.exchange.codeHash !== args.codeHash
    ) {
      return null;
    }

    const { grantId, generation } = record.exchange;
    // Mark single-use authorization code consumed immediately.
    await ctx.db.patch("gatewayOauthRequests", record._id, {
      exchange: { kind: "consumed" },
    });

    const grant = await ctx.db.get("gatewayOauthGrants", grantId);
    if (
      !grant?.active ||
      grant.revokedAt !== undefined ||
      grant.generation !== generation ||
      grant.clientId !== args.clientId ||
      grant.resource !== record.resource
    ) {
      return null;
    }

    const scopes = record.approvedScopes ?? grant.scopes;
    await ctx.db.insert("gatewayOauthTokens", {
      hash: args.accessHash,
      grantId,
      generation,
      scopes,
      usable: true,
      expiresAt: now + ACCESS_TOKEN_TTL_SECONDS * 1000,
      value: { kind: "access" },
    });
    await ctx.db.insert("gatewayOauthTokens", {
      hash: args.refreshHash,
      grantId,
      generation,
      scopes,
      usable: true,
      expiresAt: now + REFRESH_TOKEN_TTL_MS,
      value: { kind: "refresh", used: false },
    });

    return { expiresIn: ACCESS_TOKEN_TTL_SECONDS, scopes };
  },
});

export const rotateRefreshToken = internalMutation({
  args: {
    hash: v.string(),
    clientId: v.string(),
    resource: v.optional(v.string()),
    scopes: v.optional(v.array(gatewayScopeValidator)),
    accessHash: v.string(),
    refreshHash: v.string(),
  },
  returns: v.union(
    v.object({
      expiresIn: v.number(),
      scopes: v.array(gatewayScopeValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const token = await ctx.db
      .query("gatewayOauthTokens")
      .withIndex("by_hash", (q) => q.eq("hash", args.hash))
      .unique();
    if (token?.value.kind !== "refresh" || token.expiresAt <= now) {
      return null;
    }
    const grant = await ctx.db.get("gatewayOauthGrants", token.grantId);
    if (
      !grant ||
      grant.clientId !== args.clientId ||
      (args.resource !== undefined && args.resource !== grant.resource)
    ) {
      return null;
    }
    // Check grant status and generation BEFORE replay detection so tokens
    // from an older authorization can never revoke a newer reauthorization.
    if (
      !grant.active ||
      grant.revokedAt !== undefined ||
      grant.generation !== token.generation
    ) {
      return null;
    }
    // Replay detection: reuse of an already rotated refresh token in the
    // current generation revokes the grant immediately.
    if (token.value.used || !token.usable) {
      await ctx.db.patch("gatewayOauthGrants", grant._id, {
        active: false,
        revokedAt: now,
        generation: grant.generation + 1,
      });
      return null;
    }

    const effectiveScopes = args.scopes
      ? [...new Set(args.scopes)]
      : token.scopes;
    if (
      effectiveScopes.length === 0 ||
      effectiveScopes.some(
        (scope) =>
          !token.scopes.includes(scope) || !grant.scopes.includes(scope),
      )
    ) {
      return null;
    }

    // Prune a small batch of globally expired token rows (including old replay history).
    const expiredTokens = await ctx.db
      .query("gatewayOauthTokens")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(25);
    for (const row of expiredTokens) {
      if (row._id !== token._id) {
        await ctx.db.delete("gatewayOauthTokens", row._id);
      }
    }

    // Bound only currently usable tokens from the active generation (exclude replay history).
    const usableTokens = await ctx.db
      .query("gatewayOauthTokens")
      .withIndex("by_grantId_and_usable", (q) =>
        q.eq("grantId", grant._id).eq("usable", true),
      )
      .take(MAX_TOKENS_PER_GRANT + 20);
    let activeCount = 0;
    for (const row of usableTokens) {
      if (row.expiresAt <= now || row.generation !== grant.generation) {
        if (row._id !== token._id) {
          await ctx.db.delete("gatewayOauthTokens", row._id);
        }
      } else if (row._id !== token._id) {
        activeCount += 1;
      }
    }
    if (activeCount >= MAX_TOKENS_PER_GRANT) {
      return null;
    }

    await ctx.db.patch("gatewayOauthTokens", token._id, {
      usable: false,
      value: { kind: "refresh", used: true },
    });
    await ctx.db.insert("gatewayOauthTokens", {
      hash: args.accessHash,
      grantId: grant._id,
      generation: grant.generation,
      scopes: effectiveScopes,
      usable: true,
      expiresAt: now + ACCESS_TOKEN_TTL_SECONDS * 1000,
      value: { kind: "access" },
    });
    await ctx.db.insert("gatewayOauthTokens", {
      hash: args.refreshHash,
      grantId: grant._id,
      generation: grant.generation,
      scopes: effectiveScopes,
      usable: true,
      expiresAt: token.expiresAt,
      value: { kind: "refresh", used: false },
    });

    return { expiresIn: ACCESS_TOKEN_TTL_SECONDS, scopes: effectiveScopes };
  },
});

export const revokeToken = internalMutation({
  args: { hash: v.string(), clientId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const token = await ctx.db
      .query("gatewayOauthTokens")
      .withIndex("by_hash", (q) => q.eq("hash", args.hash))
      .unique();
    if (!token) return null;
    const grant = await ctx.db.get("gatewayOauthGrants", token.grantId);
    if (
      !grant ||
      grant.clientId !== args.clientId ||
      !grant.active ||
      grant.revokedAt !== undefined ||
      grant.generation !== token.generation
    ) {
      return null;
    }
    await ctx.db.patch("gatewayOauthGrants", grant._id, {
      active: false,
      revokedAt: Date.now(),
      generation: grant.generation + 1,
    });
    return null;
  },
});

export const verifyAccessTokenHash = internalQuery({
  args: {
    tokenHash: v.string(),
    resource: v.optional(v.string()),
    now: v.number(),
  },
  returns: v.union(
    v.object({
      credentialId: v.string(),
      grantId: v.id("gatewayOauthGrants"),
      userId: v.string(),
      displayName: v.string(),
      scopes: v.array(gatewayScopeValidator),
      expiresAt: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const token = await ctx.db
      .query("gatewayOauthTokens")
      .withIndex("by_hash", (q) => q.eq("hash", args.tokenHash))
      .unique();
    if (
      token?.value.kind !== "access" ||
      !token.usable ||
      token.expiresAt <= args.now
    ) {
      return null;
    }
    const grant = await ctx.db.get("gatewayOauthGrants", token.grantId);
    if (
      !grant?.active ||
      grant.revokedAt !== undefined ||
      grant.generation !== token.generation
    ) {
      return null;
    }
    if (args.resource !== undefined && grant.resource !== args.resource) {
      return null;
    }
    const scopes = token.scopes.filter((scope) => grant.scopes.includes(scope));
    return {
      credentialId: `oauth:${grant._id}:${grant.generation}`,
      grantId: grant._id,
      userId: grant.userId,
      displayName: grant.userDisplayName ?? grant.userId,
      scopes,
      expiresAt: token.expiresAt,
    };
  },
});

export const markGrantUsed = internalMutation({
  args: { grantId: v.id("gatewayOauthGrants") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const grant = await ctx.db.get("gatewayOauthGrants", args.grantId);
    if (grant) {
      await ctx.db.patch("gatewayOauthGrants", grant._id, {
        lastUsedAt: Date.now(),
      });
    }
    return null;
  },
});

export const listGrants = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("gatewayOauthGrants"),
      clientId: v.string(),
      clientName: v.string(),
      resource: v.string(),
      scopes: v.array(gatewayScopeValidator),
      createdAt: v.number(),
      lastUsedAt: v.optional(v.number()),
      connected: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const grants = await ctx.db
      .query("gatewayOauthGrants")
      .withIndex("by_userId_and_active", (q) =>
        q.eq("userId", identity.subject).eq("active", true),
      )
      .order("desc")
      .take(MAX_GRANTS_PER_USER);
    return grants.map((grant) => ({
      id: grant._id,
      clientId: grant.clientId,
      clientName: grant.clientName,
      resource: grant.resource,
      scopes: grant.scopes,
      createdAt: grant.createdAt,
      lastUsedAt: grant.lastUsedAt,
      connected: grant.active && grant.revokedAt === undefined,
    }));
  },
});

export const disconnectGrant = mutation({
  args: { grantId: v.id("gatewayOauthGrants") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED" });
    const grant = await ctx.db.get("gatewayOauthGrants", args.grantId);
    if (!grant || grant.userId !== identity.subject) {
      throw new ConvexError({ code: "GRANT_NOT_FOUND" });
    }
    if (grant.active || grant.revokedAt === undefined) {
      await ctx.db.patch("gatewayOauthGrants", grant._id, {
        active: false,
        revokedAt: Date.now(),
        generation: grant.generation + 1,
      });
    }
    return null;
  },
});
