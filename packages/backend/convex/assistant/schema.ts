import { defineTable } from "convex/server";
import { type Infer, v } from "convex/values";

export const assistantScopeKindValidator = v.union(
  v.literal("workspace"),
  v.literal("item"),
);
export type AssistantScopeKind = Infer<typeof assistantScopeKindValidator>;

export const assistantRunStatusValidator = v.union(
  v.literal("running"),
  v.literal("completed"),
  v.literal("stopped"),
  v.literal("failed"),
);
export type AssistantRunStatus = Infer<typeof assistantRunStatusValidator>;

export const assistantProposalStatusValidator = v.union(
  v.literal("ready"),
  v.literal("applied"),
  v.literal("dismissed"),
  v.literal("outdated"),
  v.literal("expired"),
);
export type AssistantProposalStatus = Infer<
  typeof assistantProposalStatusValidator
>;

export const assistantActiveContextValidator = v.object({
  route: v.optional(v.string()),
  viewLabel: v.optional(v.string()),
  selectedItemId: v.optional(v.string()),
});
export type AssistantActiveContext = Infer<
  typeof assistantActiveContextValidator
>;

export const assistantTables = {
  /** Server-owned scope mapping for every Convex Agent thread. */
  assistantThreads: defineTable({
    threadId: v.string(),
    userId: v.string(),
    scopeKind: assistantScopeKindValidator,
    scopeKey: v.string(),
    itemId: v.optional(v.id("items")),
    title: v.string(),
    createdAt: v.number(),
    lastMessageAt: v.number(),
  })
    .index("by_threadId", ["threadId"])
    .index("by_userId_and_scopeKey_and_lastMessageAt", [
      "userId",
      "scopeKey",
      "lastMessageAt",
    ]),

  /** Durable turn execution record and per-thread lock. */
  assistantRuns: defineTable({
    threadId: v.string(),
    userId: v.string(),
    scopeKind: assistantScopeKindValidator,
    scopeKey: v.string(),
    itemId: v.optional(v.id("items")),
    promptMessageId: v.string(),
    promptOrder: v.number(),
    clientRequestId: v.string(),
    activeContextJson: v.optional(v.string()),
    status: assistantRunStatusValidator,
    committedDirectWrite: v.optional(v.boolean()),
    errorCode: v.optional(v.string()),
    model: v.optional(v.string()),
    steps: v.optional(v.number()),
    inputTokens: v.optional(v.number()),
    cachedInputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    firstOutputMs: v.optional(v.number()),
    startedAt: v.number(),
    expiresAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_threadId_and_promptOrder", ["threadId", "promptOrder"])
    .index("by_threadId_and_clientRequestId", ["threadId", "clientRequestId"])
    .index("by_threadId_and_status", ["threadId", "status"]),

  /** Reviewable write proposals surfaced as inline approval cards in chat. */
  assistantProposals: defineTable({
    threadId: v.string(),
    promptMessageId: v.string(),
    toolCallId: v.string(),
    userId: v.string(),
    scopeKey: v.string(),
    targetItemId: v.id("items"),
    operationKind: v.union(v.literal("update"), v.literal("delete")),
    patchJson: v.optional(v.string()),
    beforeJson: v.string(),
    afterJson: v.optional(v.string()),
    changesJson: v.string(),
    baseRevision: v.number(),
    appliedRevision: v.optional(v.number()),
    rationale: v.optional(v.string()),
    status: assistantProposalStatusValidator,
    createdAt: v.number(),
    expiresAt: v.number(),
    resolvedAt: v.optional(v.number()),
    undoOfProposalId: v.optional(v.id("assistantProposals")),
  })
    .index("by_threadId_and_createdAt", ["threadId", "createdAt"])
    .index("by_threadId_and_toolCallId", ["threadId", "toolCallId"])
    .index("by_userId_and_targetItemId", ["userId", "targetItemId"]),
};
