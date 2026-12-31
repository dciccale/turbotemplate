/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("items domain", () => {
  it("requires authentication for writes and isolates accounts", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.items.create, { title: "Unauthorized" }),
    ).rejects.toThrow();

    const alice = t.withIdentity({ subject: "alice" });
    const bob = t.withIdentity({ subject: "bob" });

    const created = await alice.mutation(api.items.create, {
      title: "Alice roadmap",
      notes: "Draft plan",
      priority: "high",
    });
    expect(created.revision).toBe(1);
    expect(created.status).toBe("draft");

    expect(await bob.query(api.items.get, { itemId: created.id })).toBeNull();
    expect((await bob.query(api.items.list, {})).items).toEqual([]);
    await expect(
      bob.mutation(api.items.update, { itemId: created.id, title: "Hijack" }),
    ).rejects.toThrow();
  });

  it("enforces optimistic revisions and computes summaries", async () => {
    const t = convexTest(schema, modules);
    const alice = t.withIdentity({ subject: "alice" });

    const first = await alice.mutation(api.items.create, {
      title: "First",
      status: "active",
      priority: "high",
    });
    await alice.mutation(api.items.create, {
      title: "Second",
      status: "done",
      priority: "low",
    });

    const updated = await alice.mutation(api.items.update, {
      itemId: first.id,
      status: "done",
      expectedRevision: 1,
    });
    expect(updated.revision).toBe(2);

    await expect(
      alice.mutation(api.items.update, {
        itemId: first.id,
        title: "Stale write",
        expectedRevision: 1,
      }),
    ).rejects.toThrow();

    const summary = await alice.query(api.items.summarize, {});
    expect(summary).toMatchObject({
      totalCount: 2,
      truncated: false,
      byStatus: { draft: 0, active: 0, done: 2 },
      byPriority: { low: 1, medium: 0, high: 1 },
    });

    await alice.mutation(api.items.remove, {
      itemId: first.id,
      expectedRevision: 2,
    });
    expect(await alice.query(api.items.get, { itemId: first.id })).toBeNull();
  });
});
