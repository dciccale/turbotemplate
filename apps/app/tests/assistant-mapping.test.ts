import type { UIMessage } from "@convex-dev/agent";
import { describe, expect, it } from "vitest";
import { toAssistantMessages } from "@/components/assistant/conversation-mapping";

describe("toAssistantMessages", () => {
  it("skips system messages and maps tool calls, proposals, and run status", () => {
    const uiMessages = [
      {
        id: "m0",
        key: "m0",
        order: 0,
        stepOrder: 0,
        role: "system",
        status: "success",
        text: "Internal applied note",
        parts: [{ type: "text", text: "Internal applied note" }],
      },
      {
        id: "m1",
        key: "m1",
        order: 1,
        stepOrder: 0,
        role: "user",
        status: "success",
        text: "Update Roadmap to active",
        parts: [{ type: "text", text: "Update Roadmap to active" }],
      },
      {
        id: "m2",
        key: "m2",
        order: 1,
        stepOrder: 1,
        role: "assistant",
        status: "success",
        text: "Prepared a proposal.",
        parts: [
          {
            type: "tool-listItems",
            toolCallId: "tc-1",
            state: "output-available",
            output: { status: "ok", count: 2, data: [] },
          },
          {
            type: "tool-proposeItemUpdate",
            toolCallId: "tc-2",
            state: "output-available",
            output: {
              status: "proposal",
              proposalId: "prop-42",
              operationKind: "update",
              targetTitle: "Roadmap",
              changesCount: 1,
            },
          },
          { type: "text", text: "Prepared a proposal." },
        ],
      },
    ] as unknown as UIMessage[];

    const mapped = toAssistantMessages(uiMessages, [
      { order: 1, status: "completed" },
    ]);

    expect(mapped).toHaveLength(2);
    expect(mapped[0]?.role).toBe("user");
    expect(mapped[1]).toMatchObject({
      role: "assistant",
      status: "complete",
      parts: [
        {
          type: "tool",
          call: { toolName: "listItems", status: "ok", count: 2 },
        },
        {
          type: "proposal",
          proposalId: "prop-42",
        },
        {
          type: "text",
          text: "Prepared a proposal.",
        },
      ],
    });
  });

  it("reflects stopped and failed runs on assistant replies", () => {
    const uiMessages = [
      {
        id: "m1",
        key: "m1",
        order: 2,
        stepOrder: 1,
        role: "assistant",
        status: "success",
        text: "Partial",
        parts: [{ type: "text", text: "Partial" }],
      },
    ] as unknown as UIMessage[];

    expect(
      toAssistantMessages(uiMessages, [{ order: 2, status: "stopped" }])[0]
        ?.status,
    ).toBe("stopped");
    expect(
      toAssistantMessages(uiMessages, [
        { order: 2, status: "failed", committedDirectWrite: false },
      ])[0],
    ).toMatchObject({
      status: "failed",
      retryable: true,
    });
    expect(
      toAssistantMessages(uiMessages, [
        { order: 2, status: "failed", committedDirectWrite: true },
      ])[0],
    ).toMatchObject({
      status: "failed",
      retryable: false,
    });
  });
});
