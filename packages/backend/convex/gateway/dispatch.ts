import {
  createItemInputSchema,
  getItemInputSchema,
  listItemsInputSchema,
} from "@turbotemplate/cli-contracts";
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";
import {
  createItemForUser,
  getItemForUser,
  listItemsForUser,
  summarizeItemsForUser,
} from "../domain/items";
import { gatewayAuthMechanismValidator } from "./schema";

type DispatchResult =
  | { ok: true; dataJson: string }
  | { ok: false; code: string; status: number; message: string };

export const readProfile = internalQuery({
  args: { userId: v.string(), displayName: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    return JSON.stringify({
      viewer: { id: args.userId, name: args.displayName },
      locale: settings?.locale ?? null,
      theme: settings?.theme ?? "system",
    });
  },
});

export const readItems = internalQuery({
  args: {
    userId: v.string(),
    operation: v.union(
      v.literal("items.list"),
      v.literal("items.get"),
      v.literal("items.summarize"),
    ),
    inputJson: v.string(),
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
  handler: async (ctx, args): Promise<DispatchResult> => {
    if (args.operation === "items.list") {
      const input = listItemsInputSchema.parse(JSON.parse(args.inputJson));
      const data = await listItemsForUser(ctx, args.userId, input);
      return { ok: true, dataJson: JSON.stringify(data) };
    }
    if (args.operation === "items.get") {
      const input = getItemInputSchema.parse(JSON.parse(args.inputJson));
      const item = await getItemForUser(ctx, args.userId, input.itemId);
      if (!item) {
        return {
          ok: false,
          code: "NOT_FOUND",
          status: 404,
          message: "Item not found.",
        };
      }
      return { ok: true, dataJson: JSON.stringify(item) };
    }
    const summary = await summarizeItemsForUser(ctx, args.userId);
    return { ok: true, dataJson: JSON.stringify(summary) };
  },
});

export const createItem = internalMutation({
  args: {
    userId: v.string(),
    inputJson: v.string(),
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
  handler: async (ctx, args): Promise<DispatchResult> => {
    const parsed = createItemInputSchema.safeParse(JSON.parse(args.inputJson));
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Invalid item input.",
      };
    }
    try {
      const item = await createItemForUser(ctx, args.userId, parsed.data);
      return { ok: true, dataJson: JSON.stringify(item) };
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
        message: "Could not create item.",
      };
    }
  },
});

export const recordAudit = internalMutation({
  args: {
    requestId: v.string(),
    operation: v.string(),
    authMechanism: gatewayAuthMechanismValidator,
    status: v.number(),
    durationMs: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("gatewayAuditEvents", {
      ...args,
      recordedAt: Date.now(),
    });
    return null;
  },
});
