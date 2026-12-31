import { defineTable } from "convex/server";
import { type Infer, v } from "convex/values";

export const gatewayScopeValidator = v.union(
  v.literal("read:profile"),
  v.literal("read:items"),
  v.literal("write:items"),
);
export type GatewayScope = Infer<typeof gatewayScopeValidator>;

export const gatewayAuthMechanismValidator = v.union(
  v.literal("oauth"),
  v.literal("api_token"),
);
export type GatewayAuthMechanism = Infer<typeof gatewayAuthMechanismValidator>;

export const gatewayTables = {
  /** Revocable personal API tokens. Only SHA-256 hashes are stored. */
  gatewayApiTokens: defineTable({
    userId: v.string(),
    userDisplayName: v.optional(v.string()),
    name: v.string(),
    tokenPrefix: v.string(),
    tokenHash: v.string(),
    scopes: v.array(gatewayScopeValidator),
    active: v.boolean(),
    createdAt: v.number(),
    expiresAt: v.union(v.number(), v.null()),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_userId", ["userId"])
    .index("by_userId_and_active", ["userId", "active"]),

  /** Public OAuth 2.1 clients registered via Dynamic Client Registration. */
  gatewayOauthClients: defineTable({
    clientId: v.string(),
    name: v.string(),
    redirectUris: v.array(v.string()),
    scopes: v.array(gatewayScopeValidator),
    createdAt: v.number(),
    disabled: v.boolean(),
  }).index("by_clientId", ["clientId"]),

  /** Short-lived OAuth 2.1 authorization transactions bound during consent. */
  gatewayOauthRequests: defineTable({
    request: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    redirectUri: v.string(),
    resource: v.string(),
    scopes: v.array(gatewayScopeValidator),
    state: v.string(),
    codeChallenge: v.string(),
    codeChallengeMethod: v.literal("S256"),
    ownerUserId: v.optional(v.string()),
    ownerDisplayName: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("denied"),
    ),
    approvedScopes: v.optional(v.array(gatewayScopeValidator)),
    exchange: v.optional(
      v.union(
        v.object({
          kind: v.literal("ready"),
          codeHash: v.string(),
          grantId: v.id("gatewayOauthGrants"),
          generation: v.number(),
        }),
        v.object({ kind: v.literal("consumed") }),
      ),
    ),
    expiresAt: v.number(),
  })
    .index("by_request", ["request"])
    .index("by_expiresAt", ["expiresAt"]),

  /** Active or revoked OAuth 2.1 grants per (user, client, resource). */
  gatewayOauthGrants: defineTable({
    userId: v.string(),
    userDisplayName: v.optional(v.string()),
    clientId: v.string(),
    clientName: v.string(),
    resource: v.string(),
    scopes: v.array(gatewayScopeValidator),
    generation: v.number(),
    active: v.boolean(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_userId_and_clientId_and_resource", [
      "userId",
      "clientId",
      "resource",
    ])
    .index("by_userId", ["userId"])
    .index("by_userId_and_active", ["userId", "active"]),

  /** Opaque OAuth access and refresh token hashes. Used refresh hashes stay until expiry for replay detection. */
  gatewayOauthTokens: defineTable({
    hash: v.string(),
    grantId: v.id("gatewayOauthGrants"),
    generation: v.number(),
    scopes: v.array(gatewayScopeValidator),
    usable: v.boolean(),
    expiresAt: v.number(),
    value: v.union(
      v.object({ kind: v.literal("access") }),
      v.object({ kind: v.literal("refresh"), used: v.boolean() }),
    ),
  })
    .index("by_hash", ["hash"])
    .index("by_grantId", ["grantId"])
    .index("by_grantId_and_usable", ["grantId", "usable"])
    .index("by_expiresAt", ["expiresAt"]),

  /** Reviewable write proposals for gateway mutations. */
  gatewayProposals: defineTable({
    userId: v.string(),
    credentialId: v.string(),
    idempotencyKey: v.string(),
    targetItemId: v.id("items"),
    operationKind: v.union(v.literal("update"), v.literal("delete")),
    requestJson: v.string(),
    previewJson: v.string(),
    baseRevision: v.number(),
    approvalDigest: v.string(),
    status: v.union(
      v.literal("pending_approval"),
      v.literal("applied"),
      v.literal("cancelled"),
    ),
    resultJson: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    appliedAt: v.optional(v.number()),
  })
    .index("by_userId_and_idempotencyKey", ["userId", "idempotencyKey"])
    .index("by_userId_and_createdAt", ["userId", "createdAt"])
    .index("by_expiresAt", ["expiresAt"]),

  /** Request outcome telemetry without tokens, arguments, or response payloads. */
  gatewayAuditEvents: defineTable({
    requestId: v.string(),
    operation: v.string(),
    authMechanism: gatewayAuthMechanismValidator,
    status: v.number(),
    durationMs: v.number(),
    recordedAt: v.number(),
  })
    .index("by_requestId", ["requestId"])
    .index("by_recordedAt", ["recordedAt"]),
};
