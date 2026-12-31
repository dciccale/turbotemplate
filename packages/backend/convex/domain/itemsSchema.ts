import { defineTable } from "convex/server";
import { type Infer, v } from "convex/values";

export const itemStatusValidator = v.union(
  v.literal("draft"),
  v.literal("active"),
  v.literal("done"),
);
export type ItemStatus = Infer<typeof itemStatusValidator>;

export const itemPriorityValidator = v.union(
  v.literal("low"),
  v.literal("medium"),
  v.literal("high"),
);
export type ItemPriority = Infer<typeof itemPriorityValidator>;

export const itemsTables = {
  items: defineTable({
    userId: v.string(),
    title: v.string(),
    notes: v.string(),
    status: itemStatusValidator,
    priority: itemPriorityValidator,
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_and_updatedAt", ["userId", "updatedAt"])
    .index("by_userId_and_status", ["userId", "status"]),
};
