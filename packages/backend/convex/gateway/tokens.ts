import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "../_generated/server";
import { PERSONAL_TOKEN_PREFIX, randomHex, sha256Hex } from "./crypto";
import { apiTokensEnabled } from "./policy";
import { gatewayScopeValidator } from "./schema";

const MAX_ACTIVE_TOKENS_PER_USER = 25;
const MAX_TOKEN_NAME_LENGTH = 80;
const DAY_MS = 86_400_000;

export const list = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("gatewayApiTokens"),
      name: v.string(),
      tokenPrefix: v.string(),
      scopes: v.array(gatewayScopeValidator),
      createdAt: v.number(),
      expiresAt: v.union(v.number(), v.null()),
      lastUsedAt: v.optional(v.number()),
      revokedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const now = Date.now();
    const tokens = await ctx.db
      .query("gatewayApiTokens")
      .withIndex("by_userId_and_active", (q) =>
        q.eq("userId", identity.subject).eq("active", true),
      )
      .order("desc")
      .take(MAX_ACTIVE_TOKENS_PER_USER + 25);
    return tokens
      .filter(
        (token) =>
          token.revokedAt === undefined &&
          (token.expiresAt === null || token.expiresAt > now),
      )
      .slice(0, MAX_ACTIVE_TOKENS_PER_USER)
      .map((token) => ({
        id: token._id,
        name: token.name,
        tokenPrefix: token.tokenPrefix,
        scopes: token.scopes,
        createdAt: token.createdAt,
        expiresAt: token.expiresAt,
        lastUsedAt: token.lastUsedAt,
        revokedAt: token.revokedAt,
      }));
  },
});

export const insertTokenRecord = internalMutation({
  args: {
    userId: v.string(),
    userDisplayName: v.optional(v.string()),
    name: v.string(),
    tokenPrefix: v.string(),
    tokenHash: v.string(),
    scopes: v.array(gatewayScopeValidator),
    expiresAt: v.union(v.number(), v.null()),
  },
  returns: v.id("gatewayApiTokens"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("gatewayApiTokens")
      .withIndex("by_userId_and_active", (q) =>
        q.eq("userId", args.userId).eq("active", true),
      )
      .take(MAX_ACTIVE_TOKENS_PER_USER + 25);
    let activeCount = 0;
    for (const item of existing) {
      const expired = item.expiresAt !== null && item.expiresAt <= now;
      if (item.revokedAt !== undefined || expired) {
        await ctx.db.patch("gatewayApiTokens", item._id, { active: false });
      } else {
        activeCount += 1;
      }
    }
    if (activeCount >= MAX_ACTIVE_TOKENS_PER_USER) {
      throw new ConvexError({
        code: "TOKEN_LIMIT_REACHED",
        message: "Revoke an existing token before creating a new one.",
      });
    }
    return await ctx.db.insert("gatewayApiTokens", {
      ...args,
      active: true,
      createdAt: now,
    });
  },
});

export const create = action({
  args: {
    name: v.string(),
    scopes: v.array(gatewayScopeValidator),
    expiresInDays: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.object({
    id: v.id("gatewayApiTokens"),
    token: v.string(),
    tokenPrefix: v.string(),
    expiresAt: v.union(v.number(), v.null()),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    id: import("../_generated/dataModel").Id<"gatewayApiTokens">;
    token: string;
    tokenPrefix: string;
    expiresAt: number | null;
  }> => {
    if (!apiTokensEnabled()) {
      throw new ConvexError({ code: "API_TOKENS_DISABLED" });
    }
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED" });
    const name = args.name.trim();
    if (!name || name.length > MAX_TOKEN_NAME_LENGTH) {
      throw new ConvexError({ code: "INVALID_TOKEN_NAME" });
    }
    const scopes = [...new Set(args.scopes)];
    if (scopes.length === 0) {
      throw new ConvexError({ code: "SCOPES_REQUIRED" });
    }
    const days = args.expiresInDays === undefined ? 90 : args.expiresInDays;
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) {
      throw new ConvexError({ code: "INVALID_EXPIRY" });
    }
    const token = `${PERSONAL_TOKEN_PREFIX}${randomHex(32)}`;
    const tokenPrefix = token.slice(0, PERSONAL_TOKEN_PREFIX.length + 8);
    const tokenHash = await sha256Hex(token);
    const expiresAt = days === null ? null : Date.now() + days * DAY_MS;
    const id = await ctx.runMutation(
      internal.gateway.tokens.insertTokenRecord,
      {
        userId: identity.subject,
        userDisplayName: identity.name ?? identity.email ?? undefined,
        name,
        tokenPrefix,
        tokenHash,
        scopes,
        expiresAt,
      },
    );
    return { id, token, tokenPrefix, expiresAt };
  },
});

export const revoke = mutation({
  args: { tokenId: v.id("gatewayApiTokens") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED" });
    const token = await ctx.db.get("gatewayApiTokens", args.tokenId);
    if (!token || token.userId !== identity.subject) {
      throw new ConvexError({ code: "TOKEN_NOT_FOUND" });
    }
    if (token.active || token.revokedAt === undefined) {
      await ctx.db.patch("gatewayApiTokens", token._id, {
        active: false,
        revokedAt: Date.now(),
      });
    }
    return null;
  },
});

export const verifyByHash = internalQuery({
  args: { tokenHash: v.string(), now: v.number() },
  returns: v.union(
    v.object({
      credentialId: v.string(),
      tokenId: v.id("gatewayApiTokens"),
      userId: v.string(),
      displayName: v.string(),
      scopes: v.array(gatewayScopeValidator),
      expiresAt: v.union(v.number(), v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const token = await ctx.db
      .query("gatewayApiTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();
    if (!token?.active || token.revokedAt !== undefined) return null;
    if (token.expiresAt !== null && token.expiresAt <= args.now) return null;
    return {
      credentialId: `pat:${token._id}`,
      tokenId: token._id,
      userId: token.userId,
      displayName: token.userDisplayName ?? token.userId,
      scopes: token.scopes,
      expiresAt: token.expiresAt,
    };
  },
});

export const markUsed = internalMutation({
  args: { tokenId: v.id("gatewayApiTokens") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const token = await ctx.db.get("gatewayApiTokens", args.tokenId);
    if (token) {
      await ctx.db.patch("gatewayApiTokens", token._id, {
        lastUsedAt: Date.now(),
      });
    }
    return null;
  },
});
