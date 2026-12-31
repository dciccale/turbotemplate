import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { getOwnedItemDoc } from "../domain/items";
import type { AssistantScopeKind } from "./schema";

type ReadCtx = Pick<QueryCtx | MutationCtx, "db">;
type AuthCtx = QueryCtx | MutationCtx;

export type AssistantScope = {
  userId: string;
  scopeKind: AssistantScopeKind;
  scopeKey: string;
  itemId?: Id<"items">;
};

export function assistantEnabled(): boolean {
  return env.ASSISTANT_ENABLED !== "false";
}

export function makeScopeKey(
  scopeKind: AssistantScopeKind,
  itemId?: Id<"items">,
): string {
  if (scopeKind === "item") {
    if (!itemId) {
      throw new ConvexError("ASSISTANT_SCOPE_INVALID");
    }
    return `item:${itemId}`;
  }
  return "workspace";
}

/**
 * Repeats every live access check. Called before and after every tool call so
 * revoked access or deleted targets fail closed during an active turn.
 */
export async function requireAssistantScope(
  ctx: ReadCtx,
  scope: AssistantScope,
): Promise<{ scopedItem: Doc<"items"> | null }> {
  if (!assistantEnabled()) {
    throw new ConvexError("ASSISTANT_NOT_AVAILABLE");
  }
  if (scope.scopeKind === "item") {
    if (!scope.itemId) throw new ConvexError("ASSISTANT_NOT_AVAILABLE");
    const item = await ctx.db.get("items", scope.itemId);
    if (!item || item.userId !== scope.userId) {
      throw new ConvexError("ASSISTANT_NOT_AVAILABLE");
    }
    return { scopedItem: item };
  }
  return { scopedItem: null };
}

export async function resolveAssistantScope(
  ctx: AuthCtx,
  input: { scopeKind: AssistantScopeKind; itemId?: string },
): Promise<{ scope: AssistantScope; scopedItem: Doc<"items"> | null }> {
  if (!assistantEnabled()) {
    throw new ConvexError("ASSISTANT_NOT_AVAILABLE");
  }
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHENTICATED");
  }
  if (input.scopeKind === "item") {
    if (!input.itemId) {
      throw new ConvexError("ASSISTANT_NOT_AVAILABLE");
    }
    const item = await getOwnedItemDoc(ctx, identity.subject, input.itemId);
    if (!item) {
      throw new ConvexError("ASSISTANT_NOT_AVAILABLE");
    }
    const scope: AssistantScope = {
      userId: identity.subject,
      scopeKind: "item",
      scopeKey: makeScopeKey("item", item._id),
      itemId: item._id,
    };
    return { scope, scopedItem: item };
  }
  return {
    scope: {
      userId: identity.subject,
      scopeKind: "workspace",
      scopeKey: "workspace",
    },
    scopedItem: null,
  };
}

export async function getAssistantThread(ctx: ReadCtx, threadId: string) {
  return await ctx.db
    .query("assistantThreads")
    .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
    .unique();
}

/**
 * Atomically verifies that a run is still running, its thread still exists and
 * belongs to the run owner, and its live scope is still accessible.
 */
export async function requireActiveAssistantRun(
  ctx: ReadCtx,
  runId: Id<"assistantRuns">,
): Promise<{
  run: Doc<"assistantRuns">;
  thread: Doc<"assistantThreads">;
  scope: AssistantScope;
  scopedItem: Doc<"items"> | null;
}> {
  const run = await ctx.db.get("assistantRuns", runId);
  if (run?.status !== "running" || run.expiresAt <= Date.now()) {
    throw new ConvexError("ASSISTANT_STOPPED");
  }
  const thread = await getAssistantThread(ctx, run.threadId);
  if (!thread || thread.userId !== run.userId) {
    throw new ConvexError("ASSISTANT_STOPPED");
  }
  const scope: AssistantScope = {
    userId: run.userId,
    scopeKind: run.scopeKind,
    scopeKey: run.scopeKey,
    itemId: run.itemId,
  };
  const { scopedItem } = await requireAssistantScope(ctx, scope);
  return { run, thread, scope, scopedItem };
}

export async function requireOwnedAssistantThread(
  ctx: AuthCtx,
  threadId: string,
) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHENTICATED");
  }
  const thread = await getAssistantThread(ctx, threadId);
  if (!thread || thread.userId !== identity.subject) {
    throw new ConvexError("ASSISTANT_THREAD_NOT_AVAILABLE");
  }
  const scope: AssistantScope = {
    userId: thread.userId,
    scopeKind: thread.scopeKind,
    scopeKey: thread.scopeKey,
    itemId: thread.itemId,
  };
  const { scopedItem } = await requireAssistantScope(ctx, scope);
  return { thread, scope, scopedItem };
}
