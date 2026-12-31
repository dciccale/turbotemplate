import { z } from "zod";

export const itemStatusSchema = z.enum(["draft", "active", "done"]);
export type ItemStatus = z.infer<typeof itemStatusSchema>;

export const itemPrioritySchema = z.enum(["low", "medium", "high"]);
export type ItemPriority = z.infer<typeof itemPrioritySchema>;

export const itemRecordSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(140),
  notes: z.string().max(4000),
  status: itemStatusSchema,
  priority: itemPrioritySchema,
  revision: z.number().int().positive(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type ItemRecord = z.infer<typeof itemRecordSchema>;

export const itemFieldDiffSchema = z.object({
  field: z.enum(["title", "notes", "status", "priority"]),
  before: z.string(),
  after: z.string(),
});
export type ItemFieldDiff = z.infer<typeof itemFieldDiffSchema>;

export const itemPatchSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(140).optional(),
    notes: z.string().trim().max(4000).optional(),
    status: itemStatusSchema.optional(),
    priority: itemPrioritySchema.optional(),
  })
  .refine(
    (patch) =>
      patch.title !== undefined ||
      patch.notes !== undefined ||
      patch.status !== undefined ||
      patch.priority !== undefined,
    { message: "Provide at least one field to update." },
  );
export type ItemPatch = z.infer<typeof itemPatchSchema>;

export const listItemsInputSchema = z.strictObject({
  status: itemStatusSchema.optional(),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().max(8192).nullable().optional(),
});

export const listItemsOutputSchema = z.object({
  items: z.array(itemRecordSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export const getItemInputSchema = z.strictObject({
  itemId: z.string().min(1).max(256),
});

export const summarizeItemsOutputSchema = z.object({
  totalCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  byStatus: z.object({
    draft: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
  }),
  byPriority: z.object({
    low: z.number().int().nonnegative(),
    medium: z.number().int().nonnegative(),
    high: z.number().int().nonnegative(),
  }),
  recent: z.array(itemRecordSchema),
});

export const createItemInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(140),
  notes: z.string().trim().max(4000).default(""),
  status: itemStatusSchema.default("draft"),
  priority: itemPrioritySchema.default("medium"),
});

export const itemProposalChangeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("update"),
    itemId: z.string().min(1).max(256),
    expectedRevision: z.number().int().positive(),
    patch: itemPatchSchema,
  }),
  z.strictObject({
    kind: z.literal("delete"),
    itemId: z.string().min(1).max(256),
    expectedRevision: z.number().int().positive(),
  }),
]);
export type ItemProposalChange = z.infer<typeof itemProposalChangeSchema>;

export const prepareItemChangeInputSchema = z.strictObject({
  idempotencyKey: z.string().trim().min(8).max(128),
  change: itemProposalChangeSchema,
});

export const proposalStatusSchema = z.enum([
  "pending_approval",
  "applied",
  "cancelled",
]);

export const itemProposalPreviewSchema = z.object({
  before: itemRecordSchema,
  after: itemRecordSchema.nullable(),
  changes: z.array(itemFieldDiffSchema),
});

export const itemProposalDetailSchema = z.object({
  proposalId: z.string().min(1),
  operationKind: z.enum(["update", "delete"]),
  targetItemId: z.string().min(1),
  baseRevision: z.number().int().positive(),
  approvalDigest: z.string().min(1),
  status: proposalStatusSchema,
  preview: itemProposalPreviewSchema,
  createdAt: z.number(),
  expiresAt: z.number(),
  appliedAt: z.number().nullable(),
});
export type ItemProposalDetail = z.infer<typeof itemProposalDetailSchema>;

export const getProposalInputSchema = z.strictObject({
  proposalId: z.string().min(1).max(256),
});

export const applyItemChangeInputSchema = z.strictObject({
  proposalId: z.string().min(1).max(256),
  approvalDigest: z.string().min(1).max(128),
  confirm: z.boolean().default(false),
});

export const applyItemChangeOutputSchema = z.object({
  proposalId: z.string().min(1),
  status: z.literal("applied"),
  operationKind: z.enum(["update", "delete"]),
  item: itemRecordSchema.nullable(),
  appliedAt: z.number(),
});

export const listProposalsInputSchema = z.strictObject({
  limit: z.number().int().min(1).max(50).default(20),
});

export const proposalSummarySchema = z.object({
  proposalId: z.string().min(1),
  operationKind: z.enum(["update", "delete"]),
  targetItemId: z.string().min(1),
  baseRevision: z.number().int().positive(),
  status: proposalStatusSchema,
  createdAt: z.number(),
  expiresAt: z.number(),
  appliedAt: z.number().nullable(),
});

export const listProposalsOutputSchema = z.object({
  proposals: z.array(proposalSummarySchema),
});

export const cancelProposalInputSchema = z.strictObject({
  proposalId: z.string().min(1).max(256),
});

export const cancelProposalOutputSchema = z.object({
  proposalId: z.string().min(1),
  status: z.literal("cancelled"),
});
