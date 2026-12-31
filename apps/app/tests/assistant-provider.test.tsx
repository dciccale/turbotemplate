import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import en from "@turbotemplate/i18n/messages/en.json";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AssistantPanelHost,
  AssistantProvider,
  AssistantToggle,
  useWorkspaceAssistant,
} from "../components/assistant/assistant-provider";

const mockState = vi.hoisted(() => ({
  workspaceThreads: [
    { threadId: "thread-a", title: "Thread A", lastMessageAt: 2_000 },
    { threadId: "thread-b", title: "Thread B", lastMessageAt: 1_000 },
  ] as Array<{ threadId: string; title: string; lastMessageAt: number }> | null,
  itemThreads: [
    { threadId: "item-thread-1", title: "Item chat", lastMessageAt: 3_000 },
  ] as Array<{ threadId: string; title: string; lastMessageAt: number }> | null,
  sendMessage: vi.fn(),
  createThread: vi.fn(),
  noop: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/items",
}));

vi.mock("@convex-dev/agent/react", () => ({
  useUIMessages: () => ({ results: [] }),
}));

vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    if (
      typeof args === "object" &&
      args !== null &&
      "scopeKind" in args &&
      (args as { scopeKind: string }).scopeKind === "workspace"
    ) {
      return mockState.workspaceThreads;
    }
    if (
      typeof args === "object" &&
      args !== null &&
      "scopeKind" in args &&
      (args as { scopeKind: string }).scopeKind === "item"
    ) {
      return mockState.itemThreads;
    }
    return [];
  },
  useMutation: (ref: unknown) => {
    // Distinguish send/create from other mutations via function reference string/name if needed.
    const key = String(ref);
    if (key.includes("send")) return mockState.sendMessage;
    if (key.includes("create")) return mockState.createThread;
    return mockState.noop;
  },
}));

vi.mock("@turbotemplate/backend/api", () => ({
  api: {
    assistant: {
      threads: {
        list: "assistant.threads.list",
        create: "assistant.threads.create",
        rename: "assistant.threads.rename",
        remove: "assistant.threads.remove",
        listMessages: "assistant.threads.listMessages",
        getRuns: "assistant.threads.getRuns",
      },
      generation: {
        send: "assistant.generation.send",
        stop: "assistant.generation.stop",
      },
      proposals: {
        listForThread: "assistant.proposals.listForThread",
        apply: "assistant.proposals.apply",
        dismiss: "assistant.proposals.dismiss",
        undo: "assistant.proposals.undo",
      },
    },
  },
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

function ScopeProbe() {
  const assistant = useWorkspaceAssistant();
  return (
    <div>
      <span data-testid="scope-kind">{assistant?.scope.scopeKind}</span>
      <button
        type="button"
        onClick={() =>
          assistant?.openWithScope({
            scopeKind: "item",
            itemId: "item-1",
            label: "Launch checklist",
          })
        }
      >
        Open item scope
      </button>
    </div>
  );
}

function Harness() {
  return (
    <NextIntlClientProvider locale="en" messages={en}>
      <AssistantProvider>
        <AssistantToggle />
        <ScopeProbe />
        <AssistantPanelHost />
      </AssistantProvider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  mockState.workspaceThreads = [
    { threadId: "thread-a", title: "Thread A", lastMessageAt: 2_000 },
    { threadId: "thread-b", title: "Thread B", lastMessageAt: 1_000 },
  ];
  mockState.itemThreads = [
    { threadId: "item-thread-1", title: "Item chat", lastMessageAt: 3_000 },
  ];
  mockState.sendMessage.mockReset();
  mockState.createThread.mockReset();
  mockState.noop.mockReset();
});

describe("AssistantProvider", () => {
  async function selectThread(title: string) {
    const trigger = screen.getByRole("button", { name: /Conversations/i });
    if (trigger.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(trigger);
    }
    const option = await screen.findByRole("menuitemradio", {
      name: new RegExp(title),
    });
    fireEvent.click(option);
    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: /Conversations/i })
          .getAttribute("aria-expanded"),
      ).toBe("false");
    });
  }

  it("resets back to workspace scope when the currently scoped item is deleted", async () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open item scope" }));
    expect(screen.getByTestId("scope-kind").textContent).toBe("item");
    expect(
      (
        await screen.findAllByText(
          en.assistant.scopeItemLabel.replace("{title}", "Launch checklist"),
        )
      ).length,
    ).toBeGreaterThan(0);

    // Simulate item deletion: item-scoped threads query resolves to null.
    mockState.itemThreads = null;
    rerender(<Harness />);

    await waitFor(() => {
      expect(screen.getByTestId("scope-kind").textContent).toBe("workspace");
    });
    // Assistant panel stays open on workspace scope and the toggle stays mounted.
    expect(
      (await screen.findAllByText(en.assistant.scopeWorkspaceLabel)).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: en.assistant.title, hidden: true }),
    ).toBeTruthy();
  });

  it("isolates drafts per thread and restores async send failures to the originating thread", async () => {
    let rejectSend: ((err: Error) => void) | undefined;
    mockState.sendMessage.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectSend = reject;
        }),
    );

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: en.assistant.title }));

    // Initially on thread-a; type a draft.
    const composer = await screen.findByLabelText(en.assistant.composerLabel);
    fireEvent.change(composer, { target: { value: "Draft for thread A" } });
    expect((composer as HTMLTextAreaElement).value).toBe("Draft for thread A");

    // Switch to a new conversation -> composer is empty, not carrying thread A's draft.
    fireEvent.click(
      screen.getByRole("button", { name: en.assistant.newThread }),
    );
    expect((composer as HTMLTextAreaElement).value).toBe("");
    fireEvent.change(composer, { target: { value: "Draft for new thread" } });

    // Switch back to thread-a via thread menu -> thread A's draft is preserved.
    await selectThread("Thread A");
    expect((composer as HTMLTextAreaElement).value).toBe("Draft for thread A");

    // Submit on thread-a, switch to thread-b while sending, then fail the send.
    fireEvent.click(screen.getByRole("button", { name: en.assistant.send }));
    expect((composer as HTMLTextAreaElement).value).toBe("");

    await selectThread("Thread B");
    fireEvent.change(composer, { target: { value: "Draft for thread B" } });

    rejectSend?.(new Error("network failed"));

    // Thread B keeps its own draft; switching back to Thread A shows the restored failed message.
    await waitFor(() => {
      expect((composer as HTMLTextAreaElement).value).toBe(
        "Draft for thread B",
      );
    });
    await selectThread("Thread A");
    await waitFor(() => {
      expect((composer as HTMLTextAreaElement).value).toBe(
        "Draft for thread A",
      );
    });
  });
});
