import { createTool } from "@convex-dev/agent";
import type { ToolSet } from "ai";
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  type ActionCtx,
  internalMutation,
  internalQuery,
} from "../_generated/server";
import {
  createItemForUser,
  getItemForUser,
  listItemsForUser,
  summarizeItemsForUser,
} from "../domain/items";
import {
  itemPriorityValidator,
  itemStatusValidator,
} from "../domain/itemsSchema";
import { type AssistantScope, requireActiveAssistantRun } from "./scope";

export type AssistantToolOutput =
  | {
      status: "ok" | "limited";
      count?: number;
      summary?: string;
      data: unknown;
    }
  | { status: "empty" }
  | {
      status: "proposal";
      proposalId: string;
      operationKind: "update" | "delete";
      targetTitle: string;
      changesCount: number;
    }
  | { status: "error"; code: string; retryable: boolean };

export const listItemsToolQuery = internalQuery({
  args: {
    userId: v.string(),
    status: v.optional(itemStatusValidator),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    return await listItemsForUser(ctx, args.userId, {
      status: args.status,
      limit: args.limit ?? 20,
    });
  },
});

export const getItemToolQuery = internalQuery({
  args: { userId: v.string(), itemId: v.string() },
  handler: async (ctx, args) => {
    return await getItemForUser(ctx, args.userId, args.itemId);
  },
});

export const summarizeItemsToolQuery = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    return await summarizeItemsForUser(ctx, args.userId);
  },
});

export const createItemToolMutation = internalMutation({
  args: {
    runId: v.id("assistantRuns"),
    userId: v.string(),
    title: v.string(),
    notes: v.optional(v.string()),
    status: v.optional(itemStatusValidator),
    priority: v.optional(itemPriorityValidator),
  },
  handler: async (ctx, args) => {
    const { run } = await requireActiveAssistantRun(ctx, args.runId);
    if (run.userId !== args.userId || run.scopeKind !== "workspace") {
      throw new ConvexError("ASSISTANT_STOPPED");
    }
    const created = await createItemForUser(ctx, args.userId, {
      title: args.title,
      notes: args.notes,
      status: args.status,
      priority: args.priority,
    });
    await ctx.db.patch("assistantRuns", run._id, {
      committedDirectWrite: true,
    });
    return created;
  },
});

const statusSchema = z.enum(["draft", "active", "done"]);
const prioritySchema = z.enum(["low", "medium", "high"]);

export function createAssistantTools(
  ctx: ActionCtx,
  params: {
    runId: Id<"assistantRuns">;
    threadId: string;
    promptMessageId: string;
    scope: AssistantScope;
  },
): ToolSet {
  const { runId, threadId, promptMessageId, scope } = params;

  /** Repeats live scope and stop checks before and after every tool call. */
  async function guarded(
    work: () => Promise<AssistantToolOutput>,
  ): Promise<AssistantToolOutput> {
    await ctx.runQuery(internal.assistant.generation.requireActiveRun, {
      runId,
    });
    let output: AssistantToolOutput;
    try {
      output = await work();
    } catch (error) {
      if (
        error instanceof ConvexError &&
        (error.data === "ASSISTANT_STOPPED" ||
          error.data === "ASSISTANT_NOT_AVAILABLE")
      ) {
        throw error;
      }
      output = {
        status: "error",
        code: "TEMPORARILY_UNAVAILABLE",
        retryable: true,
      };
    }
    await ctx.runQuery(internal.assistant.generation.requireActiveRun, {
      runId,
    });
    return output;
  }

  const tools: ToolSet = {
    getItem: createTool({
      description:
        scope.scopeKind === "item"
          ? "Read the full current details and revision of the scoped item."
          : "Read full details and revision for one owned workspace item by ID.",
      inputSchema: z.object({
        itemId:
          scope.scopeKind === "item"
            ? z.string().optional().describe("Defaults to the scoped item.")
            : z.string().min(1).describe("The item ID to read."),
      }),
      execute: async (_toolCtx, input) =>
        guarded(async () => {
          const targetId =
            scope.scopeKind === "item"
              ? String(scope.itemId ?? "")
              : (input.itemId ?? "");
          if (
            scope.scopeKind === "item" &&
            input.itemId &&
            input.itemId !== targetId
          ) {
            return { status: "error", code: "OUT_OF_SCOPE", retryable: false };
          }
          const item = await ctx.runQuery(
            internal.assistant.tools.getItemToolQuery,
            { userId: scope.userId, itemId: targetId },
          );
          if (!item) return { status: "empty" };
          return {
            status: "ok",
            count: 1,
            summary: item.title,
            data: item,
          };
        }),
    }),

    proposeItemUpdate: createTool({
      description:
        "Prepare a reviewable update proposal for an existing owned item. Never modifies the item directly; displays a preview card so the user can click Apply.",
      inputSchema: z.object({
        itemId:
          scope.scopeKind === "item"
            ? z.string().optional().describe("Defaults to the scoped item.")
            : z.string().min(1).describe("Target item ID."),
        title: z.string().trim().min(1).max(140).optional(),
        notes: z.string().trim().max(4000).optional(),
        status: statusSchema.optional(),
        priority: prioritySchema.optional(),
        rationale: z
          .string()
          .trim()
          .max(240)
          .optional()
          .describe("Short plain-language reason for this update."),
      }),
      execute: async (_toolCtx, input, options) =>
        guarded(async () => {
          const targetId =
            scope.scopeKind === "item"
              ? String(scope.itemId ?? "")
              : (input.itemId ?? "");
          if (
            scope.scopeKind === "item" &&
            input.itemId &&
            input.itemId !== targetId
          ) {
            return { status: "error", code: "OUT_OF_SCOPE", retryable: false };
          }
          const patch = {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.priority !== undefined
              ? { priority: input.priority }
              : {}),
          };
          if (Object.keys(patch).length === 0) {
            return { status: "error", code: "NO_CHANGES", retryable: false };
          }
          const created = await ctx.runMutation(
            internal.assistant.proposals.createFromTool,
            {
              runId,
              threadId,
              promptMessageId,
              toolCallId: options.toolCallId,
              userId: scope.userId,
              scopeKey: scope.scopeKey,
              itemId: targetId,
              operation: { kind: "update", patch },
              rationale: input.rationale,
            },
          );
          return {
            status: "proposal",
            proposalId: String(created.proposalId),
            operationKind: created.operationKind,
            targetTitle: created.targetTitle,
            changesCount: created.changesCount,
          };
        }),
    }),

    proposeItemDelete: createTool({
      description:
        "Prepare a reviewable deletion proposal for an existing owned item. The user must click Apply to confirm deletion.",
      inputSchema: z.object({
        itemId:
          scope.scopeKind === "item"
            ? z.string().optional().describe("Defaults to the scoped item.")
            : z.string().min(1).describe("Target item ID."),
        rationale: z
          .string()
          .trim()
          .max(240)
          .optional()
          .describe("Short plain-language reason for deleting this item."),
      }),
      execute: async (_toolCtx, input, options) =>
        guarded(async () => {
          const targetId =
            scope.scopeKind === "item"
              ? String(scope.itemId ?? "")
              : (input.itemId ?? "");
          if (
            scope.scopeKind === "item" &&
            input.itemId &&
            input.itemId !== targetId
          ) {
            return { status: "error", code: "OUT_OF_SCOPE", retryable: false };
          }
          const created = await ctx.runMutation(
            internal.assistant.proposals.createFromTool,
            {
              runId,
              threadId,
              promptMessageId,
              toolCallId: options.toolCallId,
              userId: scope.userId,
              scopeKey: scope.scopeKey,
              itemId: targetId,
              operation: { kind: "delete" },
              rationale: input.rationale,
            },
          );
          return {
            status: "proposal",
            proposalId: String(created.proposalId),
            operationKind: created.operationKind,
            targetTitle: created.targetTitle,
            changesCount: created.changesCount,
          };
        }),
    }),
  };

  if (scope.scopeKind === "workspace") {
    tools.listItems = createTool({
      description:
        "List the user's workspace items, newest first, with optional status filter.",
      inputSchema: z.object({
        status: statusSchema.optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      execute: async (_toolCtx, input) =>
        guarded(async () => {
          const page = await ctx.runQuery(
            internal.assistant.tools.listItemsToolQuery,
            {
              userId: scope.userId,
              status: input.status,
              limit: input.limit,
            },
          );
          if (page.items.length === 0) return { status: "empty" };
          return {
            status: page.hasMore ? "limited" : "ok",
            count: page.items.length,
            data: page.items,
          };
        }),
    });

    tools.summarizeItems = createTool({
      description:
        "Compute status counts, priority counts, and the five most recently updated workspace items.",
      inputSchema: z.object({}),
      execute: async () =>
        guarded(async () => {
          const summary = await ctx.runQuery(
            internal.assistant.tools.summarizeItemsToolQuery,
            { userId: scope.userId },
          );
          if (summary.totalCount === 0) return { status: "empty" };
          return {
            status: summary.truncated ? "limited" : "ok",
            count: summary.totalCount,
            data: summary,
          };
        }),
    });

    tools.createItem = createTool({
      description:
        "Directly create a new workspace item owned by the signed-in user.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(140),
        notes: z.string().trim().max(4000).default(""),
        status: statusSchema.default("draft"),
        priority: prioritySchema.default("medium"),
      }),
      execute: async (_toolCtx, input) =>
        guarded(async () => {
          const created = await ctx.runMutation(
            internal.assistant.tools.createItemToolMutation,
            {
              runId,
              userId: scope.userId,
              title: input.title,
              notes: input.notes,
              status: input.status,
              priority: input.priority,
            },
          );
          return {
            status: "ok",
            count: 1,
            summary: created.title,
            data: created,
          };
        }),
    });
  }

  return tools;
}
