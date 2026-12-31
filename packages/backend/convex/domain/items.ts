import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { ItemPriority, ItemStatus } from "./itemsSchema";

export const ITEM_TITLE_MAX_LENGTH = 140;
export const ITEM_NOTES_MAX_LENGTH = 4_000;
export const ITEM_PAGE_MAX_LIMIT = 50;
export const ITEM_SUMMARY_SCAN_LIMIT = 200;

export type ItemRecord = {
  id: Id<"items">;
  title: string;
  notes: string;
  status: ItemStatus;
  priority: ItemPriority;
  revision: number;
  createdAt: number;
  updatedAt: number;
};

export type ItemPatch = {
  title?: string;
  notes?: string;
  status?: ItemStatus;
  priority?: ItemPriority;
};

export type ItemFieldDiff = {
  field: "title" | "notes" | "status" | "priority";
  before: string;
  after: string;
};

export type ItemProposalOperation =
  { kind: "update"; patch: ItemPatch } | { kind: "delete" };

type ReadCtx = Pick<QueryCtx | MutationCtx, "db">;

export function toItemRecord(doc: Doc<"items">): ItemRecord {
  return {
    id: doc._id,
    title: doc.title,
    notes: doc.notes,
    status: doc.status,
    priority: doc.priority,
    revision: doc.revision,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function normalizeTitle(raw: string): string {
  const title = raw.trim();
  if (!title || title.length > ITEM_TITLE_MAX_LENGTH) {
    throw new ConvexError({
      code: "INVALID_ITEM_TITLE",
      message: `Title must be between 1 and ${ITEM_TITLE_MAX_LENGTH} characters.`,
    });
  }
  return title;
}

export function normalizeNotes(raw: string): string {
  const notes = raw.trim();
  if (notes.length > ITEM_NOTES_MAX_LENGTH) {
    throw new ConvexError({
      code: "INVALID_ITEM_NOTES",
      message: `Notes must be at most ${ITEM_NOTES_MAX_LENGTH} characters.`,
    });
  }
  return notes;
}

export function normalizeItemPatch(patch: ItemPatch): ItemPatch {
  const normalized: ItemPatch = {};
  if (patch.title !== undefined) {
    normalized.title = normalizeTitle(patch.title);
  }
  if (patch.notes !== undefined) {
    normalized.notes = normalizeNotes(patch.notes);
  }
  if (patch.status !== undefined) {
    normalized.status = patch.status;
  }
  if (patch.priority !== undefined) {
    normalized.priority = patch.priority;
  }
  return normalized;
}

export function computeItemDiff(
  before: ItemRecord,
  after: ItemRecord,
): ItemFieldDiff[] {
  const diffs: ItemFieldDiff[] = [];
  if (before.title !== after.title) {
    diffs.push({ field: "title", before: before.title, after: after.title });
  }
  if (before.notes !== after.notes) {
    diffs.push({ field: "notes", before: before.notes, after: after.notes });
  }
  if (before.status !== after.status) {
    diffs.push({
      field: "status",
      before: before.status,
      after: after.status,
    });
  }
  if (before.priority !== after.priority) {
    diffs.push({
      field: "priority",
      before: before.priority,
      after: after.priority,
    });
  }
  return diffs;
}

export function previewItemOperation(
  current: ItemRecord,
  operation: ItemProposalOperation,
): {
  before: ItemRecord;
  after: ItemRecord | null;
  changes: ItemFieldDiff[];
} {
  if (operation.kind === "delete") {
    return {
      before: current,
      after: null,
      changes: [],
    };
  }
  const normalized = normalizeItemPatch(operation.patch);
  const after: ItemRecord = {
    ...current,
    ...normalized,
    revision: current.revision + 1,
  };
  const changes = computeItemDiff(current, after);
  if (changes.length === 0) {
    throw new ConvexError({
      code: "NO_CHANGES",
      message: "The requested update does not change any field.",
    });
  }
  return {
    before: current,
    after,
    changes,
  };
}

export async function getOwnedItemDoc(
  ctx: ReadCtx,
  userId: string,
  rawItemId: string,
): Promise<Doc<"items"> | null> {
  const itemId = ctx.db.normalizeId("items", rawItemId);
  if (!itemId) return null;
  const doc = await ctx.db.get("items", itemId);
  if (!doc || doc.userId !== userId) return null;
  return doc;
}

export async function getItemForUser(
  ctx: ReadCtx,
  userId: string,
  rawItemId: string,
): Promise<ItemRecord | null> {
  const doc = await getOwnedItemDoc(ctx, userId, rawItemId);
  return doc ? toItemRecord(doc) : null;
}

export async function listItemsForUser(
  ctx: ReadCtx,
  userId: string,
  options: {
    status?: ItemStatus;
    limit?: number;
    cursor?: string | null;
  } = {},
): Promise<{
  items: ItemRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const numItems = Math.max(
    1,
    Math.min(ITEM_PAGE_MAX_LIMIT, Math.trunc(options.limit ?? 20)),
  );
  const cursor = options.cursor ?? null;
  const { status } = options;
  const page =
    status !== undefined
      ? await ctx.db
          .query("items")
          .withIndex("by_userId_and_status", (q) =>
            q.eq("userId", userId).eq("status", status),
          )
          .order("desc")
          .paginate({ numItems, cursor })
      : await ctx.db
          .query("items")
          .withIndex("by_userId_and_updatedAt", (q) => q.eq("userId", userId))
          .order("desc")
          .paginate({ numItems, cursor });

  return {
    items: page.page.map(toItemRecord),
    nextCursor: page.isDone ? null : page.continueCursor,
    hasMore: !page.isDone,
  };
}

export async function summarizeItemsForUser(
  ctx: ReadCtx,
  userId: string,
): Promise<{
  totalCount: number;
  truncated: boolean;
  byStatus: Record<ItemStatus, number>;
  byPriority: Record<ItemPriority, number>;
  recent: ItemRecord[];
}> {
  const rows = await ctx.db
    .query("items")
    .withIndex("by_userId_and_updatedAt", (q) => q.eq("userId", userId))
    .order("desc")
    .take(ITEM_SUMMARY_SCAN_LIMIT + 1);

  const truncated = rows.length > ITEM_SUMMARY_SCAN_LIMIT;
  const scanned = truncated ? rows.slice(0, ITEM_SUMMARY_SCAN_LIMIT) : rows;

  const byStatus: Record<ItemStatus, number> = {
    draft: 0,
    active: 0,
    done: 0,
  };
  const byPriority: Record<ItemPriority, number> = {
    low: 0,
    medium: 0,
    high: 0,
  };

  for (const row of scanned) {
    byStatus[row.status] += 1;
    byPriority[row.priority] += 1;
  }

  return {
    totalCount: scanned.length,
    truncated,
    byStatus,
    byPriority,
    recent: scanned.slice(0, 5).map(toItemRecord),
  };
}

export async function createItemForUser(
  ctx: MutationCtx,
  userId: string,
  input: {
    title: string;
    notes?: string;
    status?: ItemStatus;
    priority?: ItemPriority;
  },
): Promise<ItemRecord> {
  const now = Date.now();
  const title = normalizeTitle(input.title);
  const notes = normalizeNotes(input.notes ?? "");
  const status = input.status ?? "draft";
  const priority = input.priority ?? "medium";
  const id = await ctx.db.insert("items", {
    userId,
    title,
    notes,
    status,
    priority,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  return {
    id,
    title,
    notes,
    status,
    priority,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateItemForUser(
  ctx: MutationCtx,
  userId: string,
  rawItemId: string,
  patch: ItemPatch,
  expectedRevision?: number,
): Promise<{
  before: ItemRecord;
  after: ItemRecord;
  changes: ItemFieldDiff[];
}> {
  const doc = await getOwnedItemDoc(ctx, userId, rawItemId);
  if (!doc) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Item not found." });
  }
  if (expectedRevision !== undefined && doc.revision !== expectedRevision) {
    throw new ConvexError({
      code: "REVISION_CONFLICT",
      message: "Item changed since it was read.",
    });
  }
  const before = toItemRecord(doc);
  const normalized = normalizeItemPatch(patch);
  const now = Date.now();
  const nextRevision = doc.revision + 1;
  const after: ItemRecord = {
    ...before,
    ...normalized,
    revision: nextRevision,
    updatedAt: now,
  };
  const changes = computeItemDiff(before, after);
  if (changes.length === 0) {
    throw new ConvexError({
      code: "NO_CHANGES",
      message: "The requested update does not change any field.",
    });
  }
  await ctx.db.patch("items", doc._id, {
    ...normalized,
    revision: nextRevision,
    updatedAt: now,
  });
  return { before, after, changes };
}

export async function deleteItemForUser(
  ctx: MutationCtx,
  userId: string,
  rawItemId: string,
  expectedRevision?: number,
): Promise<ItemRecord> {
  const doc = await getOwnedItemDoc(ctx, userId, rawItemId);
  if (!doc) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Item not found." });
  }
  if (expectedRevision !== undefined && doc.revision !== expectedRevision) {
    throw new ConvexError({
      code: "REVISION_CONFLICT",
      message: "Item changed since it was read.",
    });
  }
  const record = toItemRecord(doc);
  await ctx.db.delete("items", doc._id);
  return record;
}
