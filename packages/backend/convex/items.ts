import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  createItemForUser,
  deleteItemForUser,
  getItemForUser,
  listItemsForUser,
  summarizeItemsForUser,
  updateItemForUser,
} from "./domain/items";
import {
  itemPriorityValidator,
  itemStatusValidator,
} from "./domain/itemsSchema";

const itemRecordValidator = v.object({
  id: v.id("items"),
  title: v.string(),
  notes: v.string(),
  status: itemStatusValidator,
  priority: itemPriorityValidator,
  revision: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
});

async function requireUserId(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED" });
  return identity.subject;
}

export const list = query({
  args: {
    status: v.optional(itemStatusValidator),
    limit: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({
    items: v.array(itemRecordValidator),
    nextCursor: v.union(v.string(), v.null()),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return { items: [], nextCursor: null, hasMore: false };
    }
    return await listItemsForUser(ctx, identity.subject, args);
  },
});

export const get = query({
  args: { itemId: v.string() },
  returns: v.union(itemRecordValidator, v.null()),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return await getItemForUser(ctx, identity.subject, args.itemId);
  },
});

export const summarize = query({
  args: {},
  returns: v.union(
    v.object({
      totalCount: v.number(),
      truncated: v.boolean(),
      byStatus: v.object({
        draft: v.number(),
        active: v.number(),
        done: v.number(),
      }),
      byPriority: v.object({
        low: v.number(),
        medium: v.number(),
        high: v.number(),
      }),
      recent: v.array(itemRecordValidator),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return await summarizeItemsForUser(ctx, identity.subject);
  },
});

export const create = mutation({
  args: {
    title: v.string(),
    notes: v.optional(v.string()),
    status: v.optional(itemStatusValidator),
    priority: v.optional(itemPriorityValidator),
  },
  returns: itemRecordValidator,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await createItemForUser(ctx, userId, args);
  },
});

export const update = mutation({
  args: {
    itemId: v.string(),
    title: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: v.optional(itemStatusValidator),
    priority: v.optional(itemPriorityValidator),
    expectedRevision: v.optional(v.number()),
  },
  returns: itemRecordValidator,
  handler: async (ctx, { itemId, expectedRevision, ...patch }) => {
    const userId = await requireUserId(ctx);
    const { after } = await updateItemForUser(
      ctx,
      userId,
      itemId,
      patch,
      expectedRevision,
    );
    return after;
  },
});

export const remove = mutation({
  args: {
    itemId: v.string(),
    expectedRevision: v.optional(v.number()),
  },
  returns: itemRecordValidator,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await deleteItemForUser(
      ctx,
      userId,
      args.itemId,
      args.expectedRevision,
    );
  },
});

const DEMO_ITEMS = [
  {
    title: "Q1 Product Roadmap",
    notes:
      "Outline core milestones, engineering capacity, and key launch dates.",
    status: "active" as const,
    priority: "high" as const,
  },
  {
    title: "Customer Onboarding Checklist",
    notes: "Verify welcome emails, workspace setup steps, and billing handoff.",
    status: "draft" as const,
    priority: "medium" as const,
  },
  {
    title: "Release Readiness Review",
    notes: "Confirm type checks, browser tests, and environment configuration.",
    status: "done" as const,
    priority: "low" as const,
  },
];

export const seedDemo = mutation({
  args: {},
  returns: v.array(itemRecordValidator),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const existing = await listItemsForUser(ctx, userId, { limit: 1 });
    if (existing.items.length > 0) return existing.items;
    const created = [];
    for (const item of DEMO_ITEMS) {
      created.push(await createItemForUser(ctx, userId, item));
    }
    return created;
  },
});
