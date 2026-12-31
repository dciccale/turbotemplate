import { saveMessage } from "@convex-dev/agent";
import { ConvexError, v } from "convex/values";
import { components } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, mutation, query } from "../_generated/server";
import {
  deleteItemForUser,
  getOwnedItemDoc,
  type ItemFieldDiff,
  type ItemPatch,
  type ItemRecord,
  previewItemOperation,
  toItemRecord,
  updateItemForUser,
} from "../domain/items";
import {
  itemPriorityValidator,
  itemStatusValidator,
} from "../domain/itemsSchema";
import { assistantProposalStatusValidator } from "./schema";
import {
  requireActiveAssistantRun,
  requireOwnedAssistantThread,
} from "./scope";

const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

const itemPatchValidator = v.object({
  title: v.optional(v.string()),
  notes: v.optional(v.string()),
  status: v.optional(itemStatusValidator),
  priority: v.optional(itemPriorityValidator),
});

export type SerializedAssistantProposal = {
  id: string;
  threadId: string;
  toolCallId: string;
  targetItemId: string;
  operationKind: "update" | "delete";
  before: ItemRecord;
  after: ItemRecord | null;
  changes: ItemFieldDiff[];
  baseRevision: number;
  rationale: string | null;
  status: "ready" | "applied" | "dismissed" | "outdated" | "expired";
  canUndo: boolean;
  createdAt: number;
  expiresAt: number;
  resolvedAt: number | null;
};

export const createFromTool = internalMutation({
  args: {
    runId: v.id("assistantRuns"),
    threadId: v.string(),
    promptMessageId: v.string(),
    toolCallId: v.string(),
    userId: v.string(),
    scopeKey: v.string(),
    itemId: v.string(),
    operation: v.union(
      v.object({ kind: v.literal("update"), patch: itemPatchValidator }),
      v.object({ kind: v.literal("delete") }),
    ),
    rationale: v.optional(v.string()),
  },
  returns: v.object({
    proposalId: v.id("assistantProposals"),
    operationKind: v.union(v.literal("update"), v.literal("delete")),
    targetTitle: v.string(),
    changesCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const { run } = await requireActiveAssistantRun(ctx, args.runId);
    if (
      run.threadId !== args.threadId ||
      run.userId !== args.userId ||
      run.scopeKey !== args.scopeKey ||
      (run.scopeKind === "item" && String(run.itemId ?? "") !== args.itemId)
    ) {
      throw new ConvexError("ASSISTANT_STOPPED");
    }

    const existing = await ctx.db
      .query("assistantProposals")
      .withIndex("by_threadId_and_toolCallId", (q) =>
        q.eq("threadId", args.threadId).eq("toolCallId", args.toolCallId),
      )
      .unique();
    if (existing) {
      if (
        existing.userId !== args.userId ||
        existing.scopeKey !== args.scopeKey
      ) {
        throw new ConvexError("ASSISTANT_STOPPED");
      }
      const before = JSON.parse(existing.beforeJson) as ItemRecord;
      const changes = JSON.parse(existing.changesJson) as ItemFieldDiff[];
      return {
        proposalId: existing._id,
        operationKind: existing.operationKind,
        targetTitle: before.title,
        changesCount: changes.length,
      };
    }

    const doc = await getOwnedItemDoc(ctx, args.userId, args.itemId);
    if (!doc) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Item not found." });
    }
    const current = toItemRecord(doc);
    const preview = previewItemOperation(
      current,
      args.operation.kind === "delete"
        ? { kind: "delete" }
        : { kind: "update", patch: args.operation.patch },
    );

    const now = Date.now();
    const proposalId = await ctx.db.insert("assistantProposals", {
      threadId: args.threadId,
      promptMessageId: args.promptMessageId,
      toolCallId: args.toolCallId,
      userId: args.userId,
      scopeKey: args.scopeKey,
      targetItemId: doc._id,
      operationKind: args.operation.kind,
      patchJson:
        args.operation.kind === "update"
          ? JSON.stringify(args.operation.patch)
          : undefined,
      beforeJson: JSON.stringify(preview.before),
      afterJson: preview.after ? JSON.stringify(preview.after) : undefined,
      changesJson: JSON.stringify(preview.changes),
      baseRevision: doc.revision,
      rationale: args.rationale?.trim().slice(0, 280) || undefined,
      status: "ready",
      createdAt: now,
      expiresAt: now + PROPOSAL_TTL_MS,
    });

    return {
      proposalId,
      operationKind: args.operation.kind,
      targetTitle: current.title,
      changesCount: preview.changes.length,
    };
  },
});

async function serializeProposal(
  ctx: {
    db: {
      get: (
        table: "items",
        id: Doc<"items">["_id"],
      ) => Promise<Doc<"items"> | null>;
    };
  },
  proposal: Doc<"assistantProposals">,
  now: number,
): Promise<SerializedAssistantProposal> {
  const target = await ctx.db.get("items", proposal.targetItemId);
  let effectiveStatus = proposal.status;
  if (effectiveStatus === "ready") {
    if (proposal.expiresAt <= now) {
      effectiveStatus = "expired";
    } else if (!target || target.revision !== proposal.baseRevision) {
      effectiveStatus = "outdated";
    }
  }
  const canUndo =
    effectiveStatus === "applied" &&
    proposal.operationKind === "update" &&
    proposal.appliedRevision !== undefined &&
    target !== null &&
    target.revision === proposal.appliedRevision;

  return {
    id: proposal._id,
    threadId: proposal.threadId,
    toolCallId: proposal.toolCallId,
    targetItemId: proposal.targetItemId,
    operationKind: proposal.operationKind,
    before: JSON.parse(proposal.beforeJson) as ItemRecord,
    after: proposal.afterJson
      ? (JSON.parse(proposal.afterJson) as ItemRecord)
      : null,
    changes: JSON.parse(proposal.changesJson) as ItemFieldDiff[],
    baseRevision: proposal.baseRevision,
    rationale: proposal.rationale ?? null,
    status: effectiveStatus,
    canUndo,
    createdAt: proposal.createdAt,
    expiresAt: proposal.expiresAt,
    resolvedAt: proposal.resolvedAt ?? null,
  };
}

export const listForThread = query({
  args: { threadId: v.string() },
  returns: v.array(
    v.object({
      id: v.string(),
      threadId: v.string(),
      toolCallId: v.string(),
      targetItemId: v.string(),
      operationKind: v.union(v.literal("update"), v.literal("delete")),
      before: v.object({
        id: v.string(),
        title: v.string(),
        notes: v.string(),
        status: itemStatusValidator,
        priority: itemPriorityValidator,
        revision: v.number(),
        createdAt: v.number(),
        updatedAt: v.number(),
      }),
      after: v.union(
        v.object({
          id: v.string(),
          title: v.string(),
          notes: v.string(),
          status: itemStatusValidator,
          priority: itemPriorityValidator,
          revision: v.number(),
          createdAt: v.number(),
          updatedAt: v.number(),
        }),
        v.null(),
      ),
      changes: v.array(
        v.object({
          field: v.union(
            v.literal("title"),
            v.literal("notes"),
            v.literal("status"),
            v.literal("priority"),
          ),
          before: v.string(),
          after: v.string(),
        }),
      ),
      baseRevision: v.number(),
      rationale: v.union(v.string(), v.null()),
      status: assistantProposalStatusValidator,
      canUndo: v.boolean(),
      createdAt: v.number(),
      expiresAt: v.number(),
      resolvedAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    try {
      await requireOwnedAssistantThread(ctx, args.threadId);
    } catch {
      return [];
    }
    const rows = await ctx.db
      .query("assistantProposals")
      .withIndex("by_threadId_and_createdAt", (q) =>
        q.eq("threadId", args.threadId),
      )
      .order("desc")
      .take(50);
    const now = Date.now();
    return await Promise.all(
      rows.map((row) => serializeProposal(ctx, row, now)),
    );
  },
});

export const apply = mutation({
  args: { proposalId: v.id("assistantProposals") },
  returns: v.object({
    status: assistantProposalStatusValidator,
  }),
  handler: async (ctx, args) => {
    const proposal = await ctx.db.get("assistantProposals", args.proposalId);
    if (!proposal) throw new ConvexError("PROPOSAL_NOT_FOUND");
    const { thread } = await requireOwnedAssistantThread(
      ctx,
      proposal.threadId,
    );
    if (proposal.userId !== thread.userId) {
      throw new ConvexError("PROPOSAL_NOT_FOUND");
    }
    if (proposal.status === "applied") {
      return { status: "applied" as const };
    }
    if (proposal.status !== "ready") {
      throw new ConvexError("PROPOSAL_NOT_READY");
    }
    const now = Date.now();
    if (proposal.expiresAt <= now) {
      await ctx.db.patch("assistantProposals", proposal._id, {
        status: "expired",
        resolvedAt: now,
      });
      return { status: "expired" as const };
    }

    const target = await ctx.db.get("items", proposal.targetItemId);
    if (!target || target.userId !== thread.userId) {
      await ctx.db.patch("assistantProposals", proposal._id, {
        status: "outdated",
        resolvedAt: now,
      });
      return { status: "outdated" as const };
    }
    if (target.revision !== proposal.baseRevision) {
      await ctx.db.patch("assistantProposals", proposal._id, {
        status: "outdated",
        resolvedAt: now,
      });
      return { status: "outdated" as const };
    }

    let appliedRevision: number | undefined;
    if (proposal.operationKind === "delete") {
      await deleteItemForUser(
        ctx,
        thread.userId,
        proposal.targetItemId,
        proposal.baseRevision,
      );
    } else {
      const patch = proposal.patchJson
        ? (JSON.parse(proposal.patchJson) as ItemPatch)
        : {};
      const updated = await updateItemForUser(
        ctx,
        thread.userId,
        proposal.targetItemId,
        patch,
        proposal.baseRevision,
      );
      appliedRevision = updated.after.revision;
    }

    await ctx.db.patch("assistantProposals", proposal._id, {
      status: "applied",
      appliedRevision,
      resolvedAt: now,
    });

    const before = JSON.parse(proposal.beforeJson) as ItemRecord;
    await saveMessage(ctx, components.agent, {
      threadId: proposal.threadId,
      message: {
        role: "system",
        content: `User applied assistant proposal (${proposal.operationKind}) on item "${before.title}".`,
      },
    });

    return { status: "applied" as const };
  },
});

export const dismiss = mutation({
  args: { proposalId: v.id("assistantProposals") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const proposal = await ctx.db.get("assistantProposals", args.proposalId);
    if (!proposal) throw new ConvexError("PROPOSAL_NOT_FOUND");
    const { thread } = await requireOwnedAssistantThread(
      ctx,
      proposal.threadId,
    );
    if (proposal.userId !== thread.userId) {
      throw new ConvexError("PROPOSAL_NOT_FOUND");
    }
    if (proposal.status === "ready") {
      await ctx.db.patch("assistantProposals", proposal._id, {
        status: "dismissed",
        resolvedAt: Date.now(),
      });
    }
    return null;
  },
});

export const undo = mutation({
  args: { proposalId: v.id("assistantProposals") },
  returns: v.object({ undone: v.boolean() }),
  handler: async (ctx, args) => {
    const proposal = await ctx.db.get("assistantProposals", args.proposalId);
    if (!proposal) throw new ConvexError("PROPOSAL_NOT_FOUND");
    const { thread } = await requireOwnedAssistantThread(
      ctx,
      proposal.threadId,
    );
    if (proposal.userId !== thread.userId) {
      throw new ConvexError("PROPOSAL_NOT_FOUND");
    }
    if (
      proposal.status !== "applied" ||
      proposal.operationKind !== "update" ||
      proposal.appliedRevision === undefined
    ) {
      throw new ConvexError("PROPOSAL_UNDO_UNAVAILABLE");
    }

    const before = JSON.parse(proposal.beforeJson) as ItemRecord;
    const updated = await updateItemForUser(
      ctx,
      thread.userId,
      proposal.targetItemId,
      {
        title: before.title,
        notes: before.notes,
        status: before.status,
        priority: before.priority,
      },
      proposal.appliedRevision,
    );

    const now = Date.now();
    await ctx.db.patch("assistantProposals", proposal._id, {
      appliedRevision: undefined,
    });
    await ctx.db.insert("assistantProposals", {
      threadId: proposal.threadId,
      promptMessageId: proposal.promptMessageId,
      toolCallId: `undo:${proposal._id}:${now}`,
      userId: proposal.userId,
      scopeKey: proposal.scopeKey,
      targetItemId: proposal.targetItemId,
      operationKind: "update",
      patchJson: JSON.stringify({
        title: before.title,
        notes: before.notes,
        status: before.status,
        priority: before.priority,
      }),
      beforeJson: JSON.stringify(updated.before),
      afterJson: JSON.stringify(updated.after),
      changesJson: JSON.stringify(updated.changes),
      baseRevision: updated.before.revision,
      appliedRevision: updated.after.revision,
      rationale: "Undo previous proposal",
      status: "applied",
      createdAt: now,
      expiresAt: now + PROPOSAL_TTL_MS,
      resolvedAt: now,
      undoOfProposalId: proposal._id,
    });

    await saveMessage(ctx, components.agent, {
      threadId: proposal.threadId,
      message: {
        role: "system",
        content: `User undid assistant update on item "${before.title}".`,
      },
    });

    return { undone: true };
  },
});
