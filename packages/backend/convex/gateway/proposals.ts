import {
  applyItemChangeInputSchema,
  applyItemChangeOutputSchema,
  cancelProposalInputSchema,
  cancelProposalOutputSchema,
  getProposalInputSchema,
  type ItemProposalDetail,
  itemProposalDetailSchema,
  itemProposalPreviewSchema,
  listProposalsInputSchema,
  listProposalsOutputSchema,
  prepareItemChangeInputSchema,
} from "@turbotemplate/cli-contracts";
import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, internalQuery } from "../_generated/server";
import {
  deleteItemForUser,
  getOwnedItemDoc,
  previewItemOperation,
  toItemRecord,
  updateItemForUser,
} from "../domain/items";

const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

function toProposalDetail(doc: Doc<"gatewayProposals">): ItemProposalDetail {
  return itemProposalDetailSchema.parse({
    proposalId: doc._id,
    operationKind: doc.operationKind,
    targetItemId: doc.targetItemId,
    baseRevision: doc.baseRevision,
    approvalDigest: doc.approvalDigest,
    status: doc.status,
    preview: itemProposalPreviewSchema.parse(JSON.parse(doc.previewJson)),
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    appliedAt: doc.appliedAt ?? null,
  });
}

type ProposalResult =
  | { ok: true; dataJson: string }
  | { ok: false; code: string; status: number; message: string };

export const prepareChange = internalMutation({
  args: {
    userId: v.string(),
    credentialId: v.string(),
    inputJson: v.string(),
    approvalDigest: v.string(),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), dataJson: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      status: v.number(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args): Promise<ProposalResult> => {
    const parsed = prepareItemChangeInputSchema.safeParse(
      JSON.parse(args.inputJson),
    );
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Invalid proposal input.",
      };
    }
    const { idempotencyKey, change } = parsed.data;
    const normalizedRequestJson = JSON.stringify(change);

    const existing = await ctx.db
      .query("gatewayProposals")
      .withIndex("by_userId_and_idempotencyKey", (q) =>
        q.eq("userId", args.userId).eq("idempotencyKey", idempotencyKey),
      )
      .unique();
    if (existing) {
      if (existing.requestJson !== normalizedRequestJson) {
        return {
          ok: false,
          code: "IDEMPOTENCY_CONFLICT",
          status: 409,
          message: "Idempotency key was already used with a different change.",
        };
      }
      return {
        ok: true,
        dataJson: JSON.stringify(toProposalDetail(existing)),
      };
    }

    const doc = await getOwnedItemDoc(ctx, args.userId, change.itemId);
    if (!doc) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Item not found.",
      };
    }
    if (doc.revision !== change.expectedRevision) {
      return {
        ok: false,
        code: "REVISION_CONFLICT",
        status: 409,
        message: "Item changed since it was last read.",
      };
    }

    let preview: ReturnType<typeof previewItemOperation>;
    try {
      preview = previewItemOperation(
        toItemRecord(doc),
        change.kind === "delete"
          ? { kind: "delete" }
          : { kind: "update", patch: change.patch },
      );
    } catch (error) {
      const code =
        error instanceof ConvexError &&
        typeof error.data === "object" &&
        error.data !== null &&
        "code" in error.data &&
        typeof error.data.code === "string"
          ? error.data.code
          : "INVALID_INPUT";
      return {
        ok: false,
        code,
        status: 400,
        message: "Change proposal is invalid.",
      };
    }

    const now = Date.now();
    const id = await ctx.db.insert("gatewayProposals", {
      userId: args.userId,
      credentialId: args.credentialId,
      idempotencyKey,
      targetItemId: doc._id,
      operationKind: change.kind,
      requestJson: normalizedRequestJson,
      previewJson: JSON.stringify(preview),
      baseRevision: doc.revision,
      approvalDigest: args.approvalDigest,
      status: "pending_approval",
      createdAt: now,
      expiresAt: now + PROPOSAL_TTL_MS,
    });

    const created = await ctx.db.get("gatewayProposals", id);
    if (!created) {
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        status: 500,
        message: "Failed to persist proposal.",
      };
    }
    return { ok: true, dataJson: JSON.stringify(toProposalDetail(created)) };
  },
});

export const getProposal = internalQuery({
  args: { userId: v.string(), inputJson: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), dataJson: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      status: v.number(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args): Promise<ProposalResult> => {
    const parsed = getProposalInputSchema.safeParse(JSON.parse(args.inputJson));
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Invalid proposal ID.",
      };
    }
    const id = ctx.db.normalizeId("gatewayProposals", parsed.data.proposalId);
    if (!id) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Proposal not found.",
      };
    }
    const proposal = await ctx.db.get("gatewayProposals", id);
    if (!proposal || proposal.userId !== args.userId) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Proposal not found.",
      };
    }
    return { ok: true, dataJson: JSON.stringify(toProposalDetail(proposal)) };
  },
});

export const listProposals = internalQuery({
  args: { userId: v.string(), inputJson: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), dataJson: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      status: v.number(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args): Promise<ProposalResult> => {
    const parsed = listProposalsInputSchema.safeParse(
      JSON.parse(args.inputJson),
    );
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Invalid list parameters.",
      };
    }
    const rows = await ctx.db
      .query("gatewayProposals")
      .withIndex("by_userId_and_createdAt", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(parsed.data.limit);
    const data = listProposalsOutputSchema.parse({
      proposals: rows.map((row) => ({
        proposalId: row._id,
        operationKind: row.operationKind,
        targetItemId: row.targetItemId,
        baseRevision: row.baseRevision,
        status: row.status,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        appliedAt: row.appliedAt ?? null,
      })),
    });
    return { ok: true, dataJson: JSON.stringify(data) };
  },
});

export const cancelProposal = internalMutation({
  args: { userId: v.string(), inputJson: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), dataJson: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      status: v.number(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args): Promise<ProposalResult> => {
    const parsed = cancelProposalInputSchema.safeParse(
      JSON.parse(args.inputJson),
    );
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Invalid proposal ID.",
      };
    }
    const id = ctx.db.normalizeId("gatewayProposals", parsed.data.proposalId);
    if (!id) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Proposal not found.",
      };
    }
    const proposal = await ctx.db.get("gatewayProposals", id);
    if (!proposal || proposal.userId !== args.userId) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Proposal not found.",
      };
    }
    if (proposal.status === "applied") {
      return {
        ok: false,
        code: "PROPOSAL_ALREADY_APPLIED",
        status: 409,
        message: "Applied proposals cannot be cancelled.",
      };
    }
    if (proposal.status !== "cancelled") {
      await ctx.db.patch("gatewayProposals", proposal._id, {
        status: "cancelled",
      });
    }
    return {
      ok: true,
      dataJson: JSON.stringify(
        cancelProposalOutputSchema.parse({
          proposalId: proposal._id,
          status: "cancelled",
        }),
      ),
    };
  },
});

export const applyChange = internalMutation({
  args: { userId: v.string(), inputJson: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), dataJson: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      status: v.number(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args): Promise<ProposalResult> => {
    const parsed = applyItemChangeInputSchema.safeParse(
      JSON.parse(args.inputJson),
    );
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Invalid apply input.",
      };
    }
    const id = ctx.db.normalizeId("gatewayProposals", parsed.data.proposalId);
    if (!id) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Proposal not found.",
      };
    }
    const proposal = await ctx.db.get("gatewayProposals", id);
    if (!proposal || proposal.userId !== args.userId) {
      return {
        ok: false,
        code: "NOT_FOUND",
        status: 404,
        message: "Proposal not found.",
      };
    }
    if (proposal.approvalDigest !== parsed.data.approvalDigest) {
      return {
        ok: false,
        code: "APPROVAL_DIGEST_MISMATCH",
        status: 409,
        message: "Approval digest does not match the saved proposal.",
      };
    }
    if (proposal.status === "applied" && proposal.resultJson) {
      return { ok: true, dataJson: proposal.resultJson };
    }
    if (proposal.status === "cancelled") {
      return {
        ok: false,
        code: "PROPOSAL_CANCELLED",
        status: 409,
        message: "Proposal was cancelled.",
      };
    }
    if (proposal.expiresAt <= Date.now()) {
      return {
        ok: false,
        code: "PROPOSAL_EXPIRED",
        status: 409,
        message: "Proposal has expired. Prepare a new proposal.",
      };
    }
    if (proposal.operationKind === "delete" && !parsed.data.confirm) {
      return {
        ok: false,
        code: "CONFIRMATION_REQUIRED",
        status: 400,
        message: "Permanent deletion requires confirm=true.",
      };
    }

    const request = JSON.parse(proposal.requestJson) as
      | {
          kind: "update";
          patch: {
            title?: string;
            notes?: string;
            status?: "draft" | "active" | "done";
            priority?: "low" | "medium" | "high";
          };
        }
      | { kind: "delete" };

    try {
      const appliedAt = Date.now();
      let resultItem: ReturnType<typeof toItemRecord> | null = null;
      if (request.kind === "delete") {
        await deleteItemForUser(
          ctx,
          args.userId,
          proposal.targetItemId,
          proposal.baseRevision,
        );
      } else {
        const updated = await updateItemForUser(
          ctx,
          args.userId,
          proposal.targetItemId,
          request.patch,
          proposal.baseRevision,
        );
        resultItem = updated.after;
      }
      const result = applyItemChangeOutputSchema.parse({
        proposalId: proposal._id,
        status: "applied",
        operationKind: proposal.operationKind,
        item: resultItem,
        appliedAt,
      });
      const resultJson = JSON.stringify(result);
      await ctx.db.patch("gatewayProposals", proposal._id, {
        status: "applied",
        resultJson,
        appliedAt,
      });
      return { ok: true, dataJson: resultJson };
    } catch (error) {
      const code =
        error instanceof ConvexError &&
        typeof error.data === "object" &&
        error.data !== null &&
        "code" in error.data &&
        typeof error.data.code === "string"
          ? error.data.code
          : "APPLY_FAILED";
      return {
        ok: false,
        code,
        status:
          code === "NOT_FOUND" ? 404 : code === "REVISION_CONFLICT" ? 409 : 400,
        message:
          code === "REVISION_CONFLICT"
            ? "Target item changed since the proposal was prepared."
            : "Proposal could not be applied.",
      };
    }
  },
});
