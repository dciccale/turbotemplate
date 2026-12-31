/// <reference types="vite/client" />
import type {
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { deriveUIMessagesFromDeltas } from "@convex-dev/agent";
import { register as registerAgent } from "@convex-dev/agent/test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import * as model from "./model";
import { sanitizeStreamDeltaParts } from "./threads";

function streamResult(
  parts: LanguageModelV4StreamPart[],
  toolCall: boolean,
): LanguageModelV4StreamResult {
  return {
    stream: simulateReadableStream<LanguageModelV4StreamPart>({
      chunks: [
        { type: "stream-start", warnings: [] },
        ...parts,
        {
          type: "finish",
          finishReason: {
            unified: toolCall ? "tool-calls" : "stop",
            raw: undefined,
          },
          usage: {
            inputTokens: {
              total: 80,
              noCache: 60,
              cacheRead: 20,
              cacheWrite: 0,
            },
            outputTokens: { total: 12, text: 12, reasoning: 0 },
          },
        },
      ],
      chunkDelayInMs: null,
    }),
  };
}

const toolCallReply = (toolName: string, input: object) =>
  streamResult(
    [
      {
        type: "reasoning-start",
        id: "r",
        providerMetadata: {
          openai: { reasoningEncryptedContent: "SECRET_BLOB" },
        },
      },
      { type: "reasoning-delta", id: "r", delta: "HIDDEN_REASONING" },
      { type: "reasoning-end", id: "r" },
      {
        type: "tool-call",
        toolCallId: `call-${toolName}-${Math.random().toString(16).slice(2, 8)}`,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    true,
  );

const textReply = (text: string) =>
  streamResult(
    [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "text-end", id: "t" },
    ],
    false,
  );

function mockAssistantModels(responses: LanguageModelV4StreamResult[]) {
  const mock = new MockLanguageModelV4({ doStream: responses });
  vi.spyOn(model, "createAssistantModel").mockReturnValue(
    mock as unknown as ReturnType<typeof model.createAssistantModel>,
  );
  vi.spyOn(model, "createTitleModel").mockReturnValue(
    new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: "Workspace Roadmap Review" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 4, text: 4, reasoning: 0 },
        },
        warnings: [],
      },
    }) as unknown as ReturnType<typeof model.createTitleModel>,
  );
  return mock;
}

function createFixture() {
  const t = convexTest(schema, modules);
  registerAgent(t);
  registerRateLimiter(t);
  const alice = t.withIdentity({ subject: "alice", name: "Alice" });
  const bob = t.withIdentity({ subject: "bob", name: "Bob" });
  return { t, alice, bob };
}

async function settle(t: ReturnType<typeof createFixture>["t"]) {
  await new Promise((resolve) => setTimeout(resolve, 10));
  await t.finishInProgressScheduledFunctions();
}

beforeEach(() => {
  vi.stubEnv("ASSISTANT_ENABLED", "true");
  vi.stubEnv("ASSISTANT_STOP_POLL_MS", "10");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("in-app assistant runtime", () => {
  it("runs direct write + read tools, strips hidden reasoning, and generates thread titles", async () => {
    const { t, alice } = createFixture();
    mockAssistantModels([
      toolCallReply("createItem", {
        title: "Ship MCP baseline",
        priority: "high",
        status: "active",
      }),
      toolCallReply("listItems", { limit: 10 }),
      textReply("Created Ship MCP baseline."),
    ]);

    const threadId = await alice.mutation(api.assistant.threads.create, {
      scopeKind: "workspace",
    });
    await alice.mutation(api.assistant.generation.send, {
      threadId,
      text: "Create a high priority item to ship the MCP baseline",
      clientRequestId: "req-1",
      activeContext: { route: "/app/items", viewLabel: "Items" },
    });
    await settle(t);

    // Direct write persisted to shared items table.
    const items = await alice.query(api.items.list, {});
    expect(items.items).toHaveLength(1);
    expect(items.items[0]?.title).toBe("Ship MCP baseline");

    // Reasoning and provider metadata are stripped from messages & deltas.
    const page = await alice.query(api.assistant.threads.listMessages, {
      threadId,
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(JSON.stringify(page)).toContain("Created Ship MCP baseline.");
    expect(JSON.stringify(page)).not.toMatch(/HIDDEN_REASONING|SECRET_BLOB/);

    // AI title was generated and persisted.
    const threads = await alice.query(api.assistant.threads.list, {
      scopeKind: "workspace",
    });
    expect(threads?.[0]?.title).toBe("Workspace Roadmap Review");
  });

  it("supports reviewable proposals with apply, undo, outdated detection, and item scoping", async () => {
    const { t, alice } = createFixture();
    const item = await alice.mutation(api.items.create, {
      title: "Onboarding guide",
      status: "draft",
      priority: "medium",
    });
    const otherItem = await alice.mutation(api.items.create, {
      title: "Other item",
      status: "draft",
      priority: "low",
    });

    mockAssistantModels([
      toolCallReply("proposeItemUpdate", {
        status: "active",
        priority: "high",
        rationale: "Kick off onboarding work",
      }),
      textReply("Prepared an update proposal for Onboarding guide."),
    ]);

    const threadId = await alice.mutation(api.assistant.threads.create, {
      scopeKind: "item",
      itemId: item.id,
    });
    // Thread is isolated to this item's scope, not workspace or otherItem.
    expect(
      await alice.query(api.assistant.threads.list, { scopeKind: "workspace" }),
    ).toEqual([]);
    expect(
      await alice.query(api.assistant.threads.list, {
        scopeKind: "item",
        itemId: otherItem.id,
      }),
    ).toEqual([]);

    await alice.mutation(api.assistant.generation.send, {
      threadId,
      text: "Mark this active and high priority",
      clientRequestId: "req-prop-1",
    });
    await settle(t);

    // Item is NOT mutated before user clicks Apply!
    expect(
      (await alice.query(api.items.get, { itemId: item.id }))?.status,
    ).toBe("draft");

    const proposals = await alice.query(api.assistant.proposals.listForThread, {
      threadId,
    });
    expect(proposals).toHaveLength(1);
    const proposal = proposals[0];
    expect(proposal?.status).toBe("ready");
    if (!proposal) return;

    // User clicks Apply.
    const applied = await alice.mutation(api.assistant.proposals.apply, {
      proposalId: proposal.id as Id<"assistantProposals">,
    });
    expect(applied.status).toBe("applied");
    const afterApply = await alice.query(api.items.get, { itemId: item.id });
    expect(afterApply?.status).toBe("active");
    expect(afterApply?.priority).toBe("high");
    expect(afterApply?.revision).toBe(2);

    // User clicks Undo -> restores original values cleanly.
    const undone = await alice.mutation(api.assistant.proposals.undo, {
      proposalId: proposal.id as Id<"assistantProposals">,
    });
    expect(undone.undone).toBe(true);
    const afterUndo = await alice.query(api.items.get, { itemId: item.id });
    expect(afterUndo?.status).toBe("draft");
    expect(afterUndo?.priority).toBe("medium");
    expect(afterUndo?.revision).toBe(3);
  });

  it("enforces idempotency, busy lock, thread isolation, stream cursor isolation, and full purge", async () => {
    const { t, alice, bob } = createFixture();
    mockAssistantModels([
      textReply("First reply."),
      textReply("Second reply."),
    ]);

    const aliceThread = await alice.mutation(api.assistant.threads.create, {
      scopeKind: "workspace",
    });
    const first = await alice.mutation(api.assistant.generation.send, {
      threadId: aliceThread,
      text: "Hello",
      clientRequestId: "dup-key",
    });
    // Idempotent duplicate returns same runId.
    expect(
      await alice.mutation(api.assistant.generation.send, {
        threadId: aliceThread,
        text: "Hello",
        clientRequestId: "dup-key",
      }),
    ).toEqual(first);
    // Distinct request while running throws ASSISTANT_BUSY.
    await expect(
      alice.mutation(api.assistant.generation.send, {
        threadId: aliceThread,
        text: "Second while busy",
        clientRequestId: "other-key",
      }),
    ).rejects.toThrow("ASSISTANT_BUSY");
    await settle(t);

    // Bob cannot read or mutate Alice's thread or read its streams.
    expect(
      (
        await bob.query(api.assistant.threads.listMessages, {
          threadId: aliceThread,
          paginationOpts: { cursor: null, numItems: 20 },
        })
      ).page,
    ).toEqual([]);
    await expect(
      bob.mutation(api.assistant.threads.rename, {
        threadId: aliceThread,
        title: "Stolen",
      }),
    ).rejects.toThrow("ASSISTANT_THREAD_NOT_AVAILABLE");

    // Foreign streamId cursor passed on Bob's own thread cannot read Alice's deltas.
    const aliceStreams = await t.query(components.agent.streams.list, {
      threadId: aliceThread,
      statuses: ["streaming", "finished", "aborted"],
    });
    const bobThread = await bob.mutation(api.assistant.threads.create, {
      scopeKind: "workspace",
    });
    const bobDeltas = await bob.query(api.assistant.threads.listMessages, {
      threadId: bobThread,
      paginationOpts: { cursor: null, numItems: 0 },
      streamArgs: {
        kind: "deltas",
        cursors: aliceStreams.map((s) => ({ streamId: s.streamId, cursor: 0 })),
      },
    });
    expect(bobDeltas.streams).toEqual({ kind: "deltas", deltas: [] });

    // Deleting Alice's thread revokes access immediately and purges stored rows.
    await alice.mutation(api.assistant.threads.remove, {
      threadId: aliceThread,
    });
    expect(
      (
        await alice.query(api.assistant.threads.listMessages, {
          threadId: aliceThread,
          paginationOpts: { cursor: null, numItems: 20 },
        })
      ).page,
    ).toEqual([]);
    await t.action(internal.assistant.threads.purge, { threadId: aliceThread });
    expect(
      await t.query(components.agent.threads.getThread, {
        threadId: aliceThread,
      }),
    ).toBeNull();
  });

  it("isolates proposal toolCallId across users, blocks writes on stopped runs, and preserves stream cursor continuity", async () => {
    const { t, alice, bob } = createFixture();
    const aliceItem = await alice.mutation(api.items.create, {
      title: "Alice Private Roadmap",
      status: "draft",
      priority: "high",
    });
    const bobItem = await bob.mutation(api.items.create, {
      title: "Bob Item",
      status: "draft",
      priority: "low",
    });

    const aliceThread = await alice.mutation(api.assistant.threads.create, {
      scopeKind: "workspace",
    });
    const bobThread = await bob.mutation(api.assistant.threads.create, {
      scopeKind: "workspace",
    });

    // Create two running runs directly in DB so we can invoke write mutations deterministically.
    const now = Date.now();
    const [aliceRunId, bobRunId] = await t.run(async (ctx) => {
      const a = await ctx.db.insert("assistantRuns", {
        threadId: aliceThread,
        userId: "alice",
        scopeKind: "workspace",
        scopeKey: "workspace",
        promptMessageId: "msg-a",
        promptOrder: 1,
        clientRequestId: "c-a",
        status: "running",
        startedAt: now,
        expiresAt: now + 60_000,
      });
      const b = await ctx.db.insert("assistantRuns", {
        threadId: bobThread,
        userId: "bob",
        scopeKind: "workspace",
        scopeKey: "workspace",
        promptMessageId: "msg-b",
        promptOrder: 1,
        clientRequestId: "c-b",
        status: "running",
        startedAt: now,
        expiresAt: now + 60_000,
      });
      return [a, b] as const;
    });

    // 1. Cross-user toolCallId collision must NOT leak Alice's proposal to Bob.
    const aliceProp = await t.mutation(
      internal.assistant.proposals.createFromTool,
      {
        runId: aliceRunId,
        threadId: aliceThread,
        promptMessageId: "msg-a",
        toolCallId: "call_1",
        userId: "alice",
        scopeKey: "workspace",
        itemId: aliceItem.id,
        operation: { kind: "update", patch: { status: "active" } },
      },
    );
    const bobProp = await t.mutation(
      internal.assistant.proposals.createFromTool,
      {
        runId: bobRunId,
        threadId: bobThread,
        promptMessageId: "msg-b",
        toolCallId: "call_1",
        userId: "bob",
        scopeKey: "workspace",
        itemId: bobItem.id,
        operation: { kind: "update", patch: { status: "done" } },
      },
    );
    expect(bobProp.proposalId).not.toBe(aliceProp.proposalId);
    expect(bobProp.targetTitle).toBe("Bob Item");

    // 2. Stopping a run prevents both direct item creation and proposal creation inside the transaction.
    await alice.mutation(api.assistant.generation.stop, {
      threadId: aliceThread,
    });
    await expect(
      t.mutation(internal.assistant.tools.createItemToolMutation, {
        runId: aliceRunId,
        userId: "alice",
        title: "Should Not Be Created",
      }),
    ).rejects.toThrow("ASSISTANT_STOPPED");
    await expect(
      t.mutation(internal.assistant.proposals.createFromTool, {
        runId: aliceRunId,
        threadId: aliceThread,
        promptMessageId: "msg-a",
        toolCallId: "call_after_stop",
        userId: "alice",
        scopeKey: "workspace",
        itemId: aliceItem.id,
        operation: { kind: "delete" },
      }),
    ).rejects.toThrow("ASSISTANT_STOPPED");
    expect((await alice.query(api.items.list, {})).items).toHaveLength(1);

    // 3. Sanitizing a reasoning-only delta preserves stream cursor continuity so later text renders.
    const rawDeltas = [
      {
        streamId: "stream-1",
        start: 0,
        end: 1,
        parts: [{ type: "start" }],
      },
      {
        streamId: "stream-1",
        start: 1,
        end: 4,
        parts: [
          {
            type: "reasoning-start",
            id: "r1",
            providerMetadata: { openai: { secret: "ENCRYPTED" } },
          },
          { type: "reasoning-delta", id: "r1", delta: "PRIVATE_THOUGHT" },
          { type: "reasoning-end", id: "r1" },
        ],
      },
      {
        streamId: "stream-1",
        start: 4,
        end: 7,
        parts: [
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "Visible answer." },
          { type: "text-end", id: "t1" },
        ],
      },
    ];
    const sanitizedDeltas = rawDeltas.map((delta) => ({
      ...delta,
      parts: sanitizeStreamDeltaParts(delta.parts),
    }));
    const derived = await deriveUIMessagesFromDeltas(
      aliceThread,
      [
        {
          streamId: "stream-1",
          status: "streaming",
          format: "UIMessageChunk",
          order: 1,
          stepOrder: 0,
        },
      ],
      sanitizedDeltas,
    );
    expect(derived).toHaveLength(1);
    expect(derived[0]?.text).toBe("Visible answer.");
    expect(JSON.stringify(derived)).not.toMatch(/PRIVATE_THOUGHT|ENCRYPTED/);
  });

  it("marks failed runs with committedDirectWrite when createItem succeeds before a later model failure", async () => {
    const { t, alice } = createFixture();
    let step = 0;
    const flakyModel = new MockLanguageModelV4({
      doStream: async () => {
        step += 1;
        if (step === 1) {
          return toolCallReply("createItem", {
            title: "Committed before crash",
            priority: "high",
          });
        }
        throw new Error("Simulated upstream failure after tool commit");
      },
    });
    vi.spyOn(model, "createAssistantModel").mockReturnValue(
      flakyModel as unknown as ReturnType<typeof model.createAssistantModel>,
    );
    vi.spyOn(model, "createTitleModel").mockReturnValue(
      new MockLanguageModelV4({
        doGenerate: {
          content: [{ type: "text", text: "Flaky Run" }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 2, text: 2, reasoning: 0 },
          },
          warnings: [],
        },
      }) as unknown as ReturnType<typeof model.createTitleModel>,
    );

    const threadId = await alice.mutation(api.assistant.threads.create, {
      scopeKind: "workspace",
    });
    await alice.mutation(api.assistant.generation.send, {
      threadId,
      text: "Create item and summarize",
      clientRequestId: "req-flaky-1",
    });
    await settle(t);

    expect((await alice.query(api.items.list, {})).items).toHaveLength(1);
    const runs = await alice.query(api.assistant.threads.getRuns, { threadId });
    expect(runs[0]).toMatchObject({
      status: "failed",
      committedDirectWrite: true,
    });
  });
});
