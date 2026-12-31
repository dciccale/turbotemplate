import {
  createThread,
  listUIMessages,
  type SyncStreamsReturnValue,
  syncStreams,
  type UIMessage,
  vStreamArgs,
} from "@convex-dev/agent";
import { generateText } from "ai";
import { type PaginationResult, paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "../_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type QueryCtx,
  query,
} from "../_generated/server";
import { stopActiveRun } from "./generation";
import { createTitleModel } from "./model";
import {
  assistantRunStatusValidator,
  assistantScopeKindValidator,
} from "./schema";
import {
  getAssistantThread,
  requireOwnedAssistantThread,
  resolveAssistantScope,
} from "./scope";

const MAX_THREADS = 30;
const MAX_RUNS = 50;
const MAX_PAGE_SIZE = 50;
const TURN_END_PURGE_MS = 5_000;
const LATE_WRITE_PURGE_MS = 60_000;

function fallbackTitle(userMessage: string): string {
  const normalized = userMessage.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.length > 60 ? `${normalized.slice(0, 60)}…` : normalized;
}

/** Null means the assistant is disabled or the scope is unavailable. */
export const list = query({
  args: {
    scopeKind: assistantScopeKindValidator,
    itemId: v.optional(v.string()),
  },
  returns: v.union(
    v.null(),
    v.array(
      v.object({
        threadId: v.string(),
        title: v.string(),
        lastMessageAt: v.number(),
      }),
    ),
  ),
  handler: async (ctx, args) => {
    let scopeKey: string;
    let userId: string;
    try {
      const resolved = await resolveAssistantScope(ctx, args);
      scopeKey = resolved.scope.scopeKey;
      userId = resolved.scope.userId;
    } catch {
      return null;
    }
    const threads = await ctx.db
      .query("assistantThreads")
      .withIndex("by_userId_and_scopeKey_and_lastMessageAt", (q) =>
        q.eq("userId", userId).eq("scopeKey", scopeKey),
      )
      .order("desc")
      .take(MAX_THREADS);
    return threads.map(({ threadId, title, lastMessageAt }) => ({
      threadId,
      title,
      lastMessageAt,
    }));
  },
});

export const create = mutation({
  args: {
    scopeKind: assistantScopeKindValidator,
    itemId: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const { scope } = await resolveAssistantScope(ctx, args);
    // Omit Agent userId so server-owned assistantThreads is the sole authorization boundary.
    const threadId = await createThread(ctx, components.agent, {});
    const now = Date.now();
    await ctx.db.insert("assistantThreads", {
      threadId,
      userId: scope.userId,
      scopeKind: scope.scopeKind,
      scopeKey: scope.scopeKey,
      itemId: scope.itemId,
      title: "",
      createdAt: now,
      lastMessageAt: now,
    });
    return threadId;
  },
});

export const rename = mutation({
  args: { threadId: v.string(), title: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { thread } = await requireOwnedAssistantThread(ctx, args.threadId);
    const title = args.title.trim();
    if (!title || title.length > 80) {
      throw new ConvexError("ASSISTANT_TITLE_LENGTH");
    }
    await ctx.db.patch("assistantThreads", thread._id, { title });
    return null;
  },
});

/** Stops any active generation, revokes access immediately, and purges stored data. */
export const remove = mutation({
  args: { threadId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { thread } = await requireOwnedAssistantThread(ctx, args.threadId);
    const wasRunning = await stopActiveRun(ctx, args.threadId);
    await ctx.db.delete("assistantThreads", thread._id);
    const delays = wasRunning ? [TURN_END_PURGE_MS, LATE_WRITE_PURGE_MS] : [0];
    for (const delay of delays) {
      await ctx.scheduler.runAfter(delay, internal.assistant.threads.purge, {
        threadId: args.threadId,
      });
    }
    return null;
  },
});

export const purge = internalAction({
  args: { threadId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.runAction(components.agent.threads.deleteAllForThreadIdSync, {
      threadId: args.threadId,
    });
    await ctx.runMutation(internal.assistant.threads.deleteThreadRecords, args);
    return null;
  },
});

export const deleteThreadRecords = internalMutation({
  args: { threadId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const runs = await ctx.db
      .query("assistantRuns")
      .withIndex("by_threadId_and_promptOrder", (q) =>
        q.eq("threadId", args.threadId),
      )
      .take(100);
    for (const run of runs) {
      await ctx.db.delete("assistantRuns", run._id);
    }

    const proposals = await ctx.db
      .query("assistantProposals")
      .withIndex("by_threadId_and_createdAt", (q) =>
        q.eq("threadId", args.threadId),
      )
      .take(100);
    for (const proposal of proposals) {
      await ctx.db.delete("assistantProposals", proposal._id);
    }

    if (runs.length === 100 || proposals.length === 100) {
      await ctx.scheduler.runAfter(
        0,
        internal.assistant.threads.deleteThreadRecords,
        args,
      );
    }
    return null;
  },
});

export const getThreadTitleState = internalQuery({
  args: { threadId: v.string() },
  returns: v.union(v.object({ title: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const thread = await getAssistantThread(ctx, args.threadId);
    return thread ? { title: thread.title } : null;
  },
});

export const setGeneratedTitle = internalMutation({
  args: { threadId: v.string(), expectedTitle: v.string(), title: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const thread = await getAssistantThread(ctx, args.threadId);
    if (!thread || thread.title !== args.expectedTitle) return null;
    await ctx.db.patch("assistantThreads", thread._id, {
      title: args.title.slice(0, 80),
    });
    return null;
  },
});

export const generateTitle = internalAction({
  args: {
    threadId: v.string(),
    userMessage: v.string(),
    fallback: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const state = await ctx.runQuery(
      internal.assistant.threads.getThreadTitleState,
      { threadId: args.threadId },
    );
    if (!state || state.title !== args.fallback) return null;
    try {
      const result = await generateText({
        model: createTitleModel(),
        system:
          "Write a concise conversation title (at most 6 words) in the same language as the user message. Reply with only the title and no trailing punctuation.",
        prompt: args.userMessage.slice(0, 500),
      });
      const firstLine = result.text
        .split("\n")
        .map((line) => line.trim())
        .find(Boolean);
      const cleaned = (firstLine ?? "")
        .replace(/^["'`#\-*\s]+|["'`.,!?;:\s]+$/g, "")
        .trim()
        .slice(0, 80);
      if (!cleaned) return null;
      await ctx.runMutation(internal.assistant.threads.setGeneratedTitle, {
        threadId: args.threadId,
        expectedTitle: args.fallback,
        title: cleaned,
      });
    } catch {
      // Deterministic fallback title is already saved on the thread.
    }
    return null;
  },
});

async function canReadThread(ctx: QueryCtx, threadId: string) {
  try {
    await requireOwnedAssistantThread(ctx, threadId);
    return true;
  } catch {
    return false;
  }
}

export const getRuns = query({
  args: { threadId: v.string() },
  returns: v.array(
    v.object({
      order: v.number(),
      status: assistantRunStatusValidator,
      committedDirectWrite: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    if (!(await canReadThread(ctx, args.threadId))) return [];
    const runs = await ctx.db
      .query("assistantRuns")
      .withIndex("by_threadId_and_promptOrder", (q) =>
        q.eq("threadId", args.threadId),
      )
      .order("desc")
      .take(MAX_RUNS);
    return runs.map((run) => ({
      order: run.promptOrder,
      status: run.status,
      committedDirectWrite: Boolean(run.committedDirectWrite),
    }));
  },
});

export const listMessages = query({
  args: {
    threadId: v.string(),
    paginationOpts: paginationOptsValidator,
    streamArgs: vStreamArgs,
  },
  handler: async (
    ctx,
    args,
  ): Promise<
    PaginationResult<UIMessage> & { streams: SyncStreamsReturnValue }
  > => {
    if (!(await canReadThread(ctx, args.threadId))) {
      return {
        page: [],
        isDone: true,
        continueCursor: "",
        streams:
          args.streamArgs?.kind === "deltas"
            ? { kind: "deltas", deltas: [] }
            : { kind: "list", messages: [] },
      };
    }

    // Restrict delta cursors strictly to streams owned by this thread.
    let safeStreamArgs = args.streamArgs ?? { kind: "list" as const };
    if (safeStreamArgs.kind === "deltas") {
      const threadStreams = await ctx.runQuery(components.agent.streams.list, {
        threadId: args.threadId,
        statuses: ["streaming", "finished", "aborted"],
      });
      const owned = new Set(threadStreams.map((stream) => stream.streamId));
      safeStreamArgs = {
        kind: "deltas",
        cursors: safeStreamArgs.cursors.filter((cursor) =>
          owned.has(cursor.streamId),
        ),
      };
    }

    const numItems =
      args.paginationOpts.numItems === 0
        ? 0
        : Math.max(1, Math.min(MAX_PAGE_SIZE, args.paginationOpts.numItems));

    const [paginated, streams] = await Promise.all([
      listUIMessages(ctx, components.agent, {
        threadId: args.threadId,
        paginationOpts: { ...args.paginationOpts, numItems },
      }),
      syncStreams(ctx, components.agent, {
        threadId: args.threadId,
        streamArgs: safeStreamArgs,
      }),
    ]);

    const activeOrders = new Set(
      streams?.kind === "list"
        ? streams.messages.map((stream) => stream.order)
        : [],
    );

    return {
      ...paginated,
      page: paginated.page.map((message) => ({
        ...message,
        parts: message.parts.filter(isPublicPart).map(stripProviderMetadata),
        status:
          message.role === "assistant" &&
          message.status !== "failed" &&
          activeOrders.has(message.order)
            ? ("streaming" as const)
            : message.status,
      })),
      streams:
        streams?.kind === "deltas"
          ? {
              kind: "deltas",
              deltas: streams.deltas.map((delta) => ({
                ...delta,
                parts: sanitizeStreamDeltaParts(delta.parts),
              })),
            }
          : (streams ?? { kind: "list", messages: [] }),
    };
  },
});

export { fallbackTitle, sanitizeStreamDeltaParts };

function isPublicPart(part: { type: string }) {
  return !part.type.startsWith("reasoning");
}

function stripProviderMetadata<T extends object>(part: T): T {
  const copy = { ...part } as Record<string, unknown>;
  delete copy.providerMetadata;
  delete copy.callProviderMetadata;
  delete copy.resultProviderMetadata;
  return copy as T;
}

/**
 * Strips private reasoning chunks and provider metadata while preserving
 * cursor continuity in `@convex-dev/agent`'s `collectContiguousStreamParts`.
 * A delta whose chunks were all private emits a transient no-op `data-redacted`
 * chunk so the reducer advances the cursor without adding any visible part.
 */
function sanitizeStreamDeltaParts<T extends { type: string }>(
  parts: readonly T[],
): T[] {
  if (parts.length === 0) return [];
  const filtered = parts.filter(isPublicPart).map(stripProviderMetadata);
  if (filtered.length > 0) return filtered;
  return [
    { type: "data-redacted", data: null, transient: true } as unknown as T,
  ];
}
