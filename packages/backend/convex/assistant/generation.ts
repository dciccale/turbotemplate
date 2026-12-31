import { Agent, abortStream, saveMessage } from "@convex-dev/agent";
import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { isStepCount } from "ai";
import { ConvexError, v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
} from "../_generated/server";
import { toItemRecord } from "../domain/items";
import {
  ASSISTANT_MAX_STEPS,
  createAssistantModel,
  getAssistantModelId,
} from "./model";
import { buildAssistantInstructions } from "./prompt";
import {
  type AssistantActiveContext,
  assistantActiveContextValidator,
} from "./schema";
import {
  requireActiveAssistantRun,
  requireOwnedAssistantThread,
} from "./scope";
import { fallbackTitle } from "./threads";
import { createAssistantTools } from "./tools";

const MAX_MESSAGE_LENGTH = 4_000;
const RUN_EXPIRY_MS = 12 * MINUTE;
const STOP_POLL_MS = 1_000;
const STREAM_THROTTLE_MS = 150;

const limiter = new RateLimiter(components.rateLimiter, {
  assistantBurst: {
    kind: "token bucket",
    rate: 12,
    period: MINUTE,
    capacity: 3,
  },
  assistantDaily: {
    kind: "fixed window",
    rate: 100,
    period: 24 * HOUR,
    start: 0,
  },
});

async function getActiveRun(ctx: QueryCtx | MutationCtx, threadId: string) {
  return await ctx.db
    .query("assistantRuns")
    .withIndex("by_threadId_and_status", (q) =>
      q.eq("threadId", threadId).eq("status", "running"),
    )
    .order("desc")
    .first();
}

async function finishRun(
  ctx: MutationCtx,
  run: Doc<"assistantRuns">,
  status: "completed" | "stopped" | "failed",
  errorCode?: string,
) {
  await ctx.db.patch("assistantRuns", run._id, {
    status,
    errorCode,
    finishedAt: Date.now(),
  });
}

export const send = mutation({
  args: {
    threadId: v.string(),
    text: v.string(),
    clientRequestId: v.string(),
    activeContext: v.optional(assistantActiveContextValidator),
  },
  returns: v.object({ runId: v.id("assistantRuns") }),
  handler: async (ctx, args) => {
    const { thread, scope } = await requireOwnedAssistantThread(
      ctx,
      args.threadId,
    );
    const text = args.text.trim();
    if (!text || text.length > MAX_MESSAGE_LENGTH) {
      throw new ConvexError("ASSISTANT_MESSAGE_LENGTH");
    }
    if (!args.clientRequestId || args.clientRequestId.length > 64) {
      throw new ConvexError("ASSISTANT_REQUEST_ID");
    }

    const duplicate = await ctx.db
      .query("assistantRuns")
      .withIndex("by_threadId_and_clientRequestId", (q) =>
        q
          .eq("threadId", args.threadId)
          .eq("clientRequestId", args.clientRequestId),
      )
      .unique();
    if (duplicate) return { runId: duplicate._id };

    const now = Date.now();
    const active = await getActiveRun(ctx, args.threadId);
    if (active && active.expiresAt > now) {
      throw new ConvexError("ASSISTANT_BUSY");
    }
    if (active) await finishRun(ctx, active, "failed", "EXPIRED");

    for (const name of ["assistantBurst", "assistantDaily"] as const) {
      await limiter.limit(ctx, name, { key: scope.userId, throws: true });
    }

    const { messageId, message } = await saveMessage(ctx, components.agent, {
      threadId: args.threadId,
      prompt: text,
    });
    const runId = await ctx.db.insert("assistantRuns", {
      threadId: args.threadId,
      userId: scope.userId,
      scopeKind: scope.scopeKind,
      scopeKey: scope.scopeKey,
      itemId: scope.itemId,
      promptMessageId: messageId,
      promptOrder: message.order,
      clientRequestId: args.clientRequestId,
      activeContextJson: args.activeContext
        ? JSON.stringify(args.activeContext)
        : undefined,
      status: "running",
      startedAt: now,
      expiresAt: now + RUN_EXPIRY_MS,
    });

    const needsTitle = !thread.title;
    const initialTitle = needsTitle ? fallbackTitle(text) : undefined;
    await ctx.db.patch("assistantThreads", thread._id, {
      lastMessageAt: now,
      ...(initialTitle ? { title: initialTitle } : {}),
    });

    await ctx.scheduler.runAfter(0, internal.assistant.generation.run, {
      runId,
    });
    if (initialTitle) {
      await ctx.scheduler.runAfter(
        0,
        internal.assistant.threads.generateTitle,
        {
          threadId: args.threadId,
          userMessage: text,
          fallback: initialTitle,
        },
      );
    }

    return { runId };
  },
});

export const stop = mutation({
  args: { threadId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwnedAssistantThread(ctx, args.threadId);
    await stopActiveRun(ctx, args.threadId);
    return null;
  },
});

export async function stopActiveRun(ctx: MutationCtx, threadId: string) {
  const active = await getActiveRun(ctx, threadId);
  if (!active) return false;
  await finishRun(ctx, active, "stopped");
  await abortStream(ctx, components.agent, {
    threadId: active.threadId,
    order: active.promptOrder,
    reason: "stopped",
  });
  return true;
}

export const requireActiveRun = internalQuery({
  args: { runId: v.id("assistantRuns") },
  handler: async (ctx, args) => {
    const { run, scope, scopedItem } = await requireActiveAssistantRun(
      ctx,
      args.runId,
    );
    return {
      threadId: run.threadId,
      promptMessageId: run.promptMessageId,
      scope,
      scopedItem: scopedItem ? toItemRecord(scopedItem) : null,
      activeContext: run.activeContextJson
        ? (JSON.parse(run.activeContextJson) as AssistantActiveContext)
        : null,
    };
  },
});

export const complete = internalMutation({
  args: {
    runId: v.id("assistantRuns"),
    outcome: v.union(v.literal("completed"), v.literal("failed")),
    errorCode: v.optional(v.string()),
    steps: v.optional(v.number()),
    inputTokens: v.optional(v.number()),
    cachedInputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    firstOutputMs: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { runId, outcome, errorCode, ...usage } = args;
    const run = await ctx.db.get("assistantRuns", runId);
    if (!run) return null;
    await ctx.db.patch("assistantRuns", runId, {
      ...usage,
      model: getAssistantModelId(),
    });
    if (run.status === "running") {
      await finishRun(ctx, run, outcome, errorCode);
    }
    return null;
  },
});

export const run = internalAction({
  args: { runId: v.id("assistantRuns") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const startedAt = Date.now();
    let firstOutputMs: number | undefined;
    let steps = 0;
    const abort = new AbortController();
    let polling = true;
    let cancelPollSleep: (() => void) | undefined;
    const pollMs = Number(process.env.ASSISTANT_STOP_POLL_MS) || STOP_POLL_MS;

    const poll = async () => {
      while (polling) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            cancelPollSleep = undefined;
            resolve();
          }, pollMs);
          cancelPollSleep = () => {
            clearTimeout(timer);
            cancelPollSleep = undefined;
            resolve();
          };
        });
        if (!polling) return;
        try {
          await ctx.runQuery(internal.assistant.generation.requireActiveRun, {
            runId: args.runId,
          });
        } catch {
          abort.abort("stopped");
          return;
        }
      }
    };

    let polled: Promise<void> | undefined;
    try {
      const state = await ctx.runQuery(
        internal.assistant.generation.requireActiveRun,
        { runId: args.runId },
      );
      polled = poll();
      const agent = new Agent(components.agent, {
        name: "workspaceAssistant",
        languageModel: createAssistantModel(),
        instructions: buildAssistantInstructions({
          scope: state.scope,
          scopedItem: state.scopedItem,
          activeContext: state.activeContext,
        }),
        tools: createAssistantTools(ctx, {
          runId: args.runId,
          threadId: state.threadId,
          promptMessageId: state.promptMessageId,
          scope: state.scope,
        }),
        contextOptions: { recentMessages: 20 },
        stopWhen: isStepCount(ASSISTANT_MAX_STEPS),
      });

      const result = await agent.streamText(
        ctx,
        { threadId: state.threadId },
        {
          promptMessageId: state.promptMessageId,
          abortSignal: abort.signal,
          onChunk: ({ chunk }) => {
            if (
              chunk.type === "text-delta" ||
              chunk.type === "tool-input-start" ||
              chunk.type === "tool-call"
            ) {
              firstOutputMs ??= Date.now() - startedAt;
            }
          },
          onStepEnd: () => {
            steps += 1;
          },
        },
        {
          saveStreamDeltas: {
            chunking: "word",
            throttleMs: STREAM_THROTTLE_MS,
          },
        },
      );
      await result.consumeStream();
      if (abort.signal.aborted) {
        return await finish("STOPPED");
      }
      const usage = await result.totalUsage;
      const hasText = (await result.text).trim().length > 0;
      await ctx.runMutation(internal.assistant.generation.complete, {
        runId: args.runId,
        outcome: hasText ? "completed" : "failed",
        errorCode: hasText ? undefined : "EMPTY_REPLY",
        steps,
        inputTokens: usage.inputTokens,
        cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens,
        outputTokens: usage.outputTokens,
        firstOutputMs,
      });
      return null;
    } catch {
      return await finish(
        abort.signal.aborted ? "STOPPED" : "GENERATION_FAILED",
      );
    } finally {
      polling = false;
      cancelPollSleep?.();
      await polled;
    }

    async function finish(errorCode: string) {
      await ctx.runMutation(internal.assistant.generation.complete, {
        runId: args.runId,
        outcome: "failed",
        errorCode,
        steps,
        firstOutputMs,
      });
      return null;
    }
  },
});
