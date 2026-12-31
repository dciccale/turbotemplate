"use client";

import { useUIMessages } from "@convex-dev/agent/react";
import { api } from "@turbotemplate/backend/api";
import type { Id } from "@turbotemplate/backend/dataModel";
import { Button } from "@turbotemplate/ui/components/ui/button";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { Sparkles } from "lucide-react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { AssistantComposer } from "./assistant-composer";
import { AssistantPanel } from "./assistant-panel";
import { AssistantThread } from "./assistant-thread";
import { toAssistantMessages } from "./conversation-mapping";
import { ProposalCard } from "./proposal-card";
import {
  type AssistantContextBadge,
  type AssistantScopeTarget,
  scopeKeyForTarget,
} from "./types";

const PAGE_SIZE = 30;
const NEW_THREAD = "__new__";

type AssistantContextValue = {
  open: boolean;
  scope: AssistantScopeTarget;
  available: boolean;
  activeViewLabel?: string;
  threads: Array<{ threadId: string; title: string; lastMessageAt: number }>;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  openWithScope: (scope: AssistantScopeTarget) => void;
  setScope: (scope: AssistantScopeTarget) => void;
  setActiveViewLabel: (label: string | undefined) => void;
};

const AssistantContext = createContext<AssistantContextValue | null>(null);

export function useWorkspaceAssistant() {
  return useContext(AssistantContext);
}

export function AssistantToggle() {
  const t = useTranslations("assistant");
  const assistant = useContext(AssistantContext);
  if (!assistant?.available) return null;
  return (
    <Button
      type="button"
      variant={assistant.open ? "secondary" : "ghost"}
      size="sm"
      className="gap-1.5"
      aria-pressed={assistant.open}
      aria-keyshortcuts="Meta+J Control+J"
      onClick={assistant.toggle}
    >
      <Sparkles className="size-4 text-brand-ink" aria-hidden="true" />
      <span>{t("title")}</span>
    </Button>
  );
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<AssistantScopeTarget>({
    scopeKind: "workspace",
  });
  const [activeViewLabel, setActiveViewLabel] = useState<string | undefined>();

  const workspaceThreads = useQuery(api.assistant.threads.list, {
    scopeKind: "workspace",
  });
  const itemThreads = useQuery(
    api.assistant.threads.list,
    scope.scopeKind === "item"
      ? { scopeKind: "item", itemId: scope.itemId }
      : "skip",
  );
  const available = Array.isArray(workspaceThreads);
  const threads =
    scope.scopeKind === "item" ? (itemThreads ?? []) : (workspaceThreads ?? []);

  // Reset to workspace if the currently scoped item was deleted or became inaccessible.
  useEffect(() => {
    if (scope.scopeKind === "item" && itemThreads === null) {
      setScope({ scopeKind: "workspace" });
    }
  }, [scope.scopeKind, itemThreads]);

  const toggle = useCallback(() => setOpen((value) => !value), []);
  const openWithScope = useCallback((next: AssistantScopeTarget) => {
    setScope(next);
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!available) return;
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key.toLowerCase() !== "j" ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      event.preventDefault();
      setOpen((value) => !value);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available]);

  const value = useMemo<AssistantContextValue>(
    () => ({
      open,
      scope,
      available,
      activeViewLabel,
      threads,
      toggle,
      setOpen,
      openWithScope,
      setScope,
      setActiveViewLabel,
    }),
    [open, scope, available, activeViewLabel, threads, toggle, openWithScope],
  );

  return <AssistantContext value={value}>{children}</AssistantContext>;
}

export function AssistantPanelHost() {
  const assistant = useContext(AssistantContext);
  if (!assistant?.available) return null;
  const { open, scope, threads, activeViewLabel, setOpen, setScope } =
    assistant;
  return (
    <ScopedAssistantConversation
      // Remount on scope switch so drafts and threads never cross entities.
      key={scopeKeyForTarget(scope)}
      scope={scope}
      threads={threads}
      open={open}
      onOpenChange={setOpen}
      activeViewLabel={activeViewLabel}
      onResetScope={
        scope.scopeKind === "item"
          ? () => setScope({ scopeKind: "workspace" })
          : undefined
      }
    />
  );
}

function ScopedAssistantConversation({
  scope,
  threads,
  open,
  onOpenChange,
  activeViewLabel,
  onResetScope,
}: {
  scope: AssistantScopeTarget;
  threads: Array<{ threadId: string; title: string; lastMessageAt: number }>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeViewLabel?: string;
  onResetScope?: () => void;
}) {
  const t = useTranslations("assistant");
  const locale = useLocale();
  const pathname = usePathname();
  const [selected, setSelected] = useState<string | null>(null);
  const [draftsByKey, setDraftsByKey] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);

  const threadId =
    selected === NEW_THREAD ? null : (selected ?? threads[0]?.threadId ?? null);
  const draftKey = threadId ?? NEW_THREAD;
  const draft = draftsByKey[draftKey] ?? "";
  const activeKeyRef = useRef(draftKey);
  activeKeyRef.current = draftKey;

  const setDraftForKey = useCallback((key: string, value: string) => {
    setDraftsByKey((current) => {
      if ((current[key] ?? "") === value) return current;
      if (!value) {
        const next = { ...current };
        delete next[key];
        return next;
      }
      return { ...current, [key]: value };
    });
  }, []);

  const createThread = useMutation(api.assistant.threads.create);
  const renameThread = useMutation(api.assistant.threads.rename);
  const removeThread = useMutation(api.assistant.threads.remove);
  const sendMessage = useMutation(api.assistant.generation.send);
  const stopGeneration = useMutation(api.assistant.generation.stop);
  const applyProposal = useMutation(api.assistant.proposals.apply);
  const dismissProposal = useMutation(api.assistant.proposals.dismiss);
  const undoProposal = useMutation(api.assistant.proposals.undo);

  const target = open && threadId ? { threadId } : "skip";
  const { results } = useUIMessages(
    api.assistant.threads.listMessages,
    target,
    {
      initialNumItems: PAGE_SIZE,
      stream: true,
    },
  );
  const runs = useQuery(api.assistant.threads.getRuns, target) ?? [];
  const proposals =
    useQuery(api.assistant.proposals.listForThread, target) ?? [];
  const proposalsById = useMemo(
    () => new Map(proposals.map((proposal) => [proposal.id, proposal])),
    [proposals],
  );

  const generating = runs.some((run) => run.status === "running");
  const messages = threadId ? toAssistantMessages(results, runs) : [];

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [locale],
  );

  const sendErrorText = useCallback(
    (error: unknown) => {
      const data = error instanceof ConvexError ? error.data : undefined;
      if (data === "ASSISTANT_BUSY") return t("errorBusy");
      if (
        typeof data === "object" &&
        data !== null &&
        "kind" in data &&
        data.kind === "RateLimited"
      ) {
        return t("errorRateLimited");
      }
      return t("errorSend");
    },
    [t],
  );

  async function submit(text: string) {
    if (inFlight.current || generating) return;
    const originKey = draftKey;
    let targetKey = originKey;
    inFlight.current = true;
    setSending(true);
    setDraftForKey(originKey, "");
    try {
      const id =
        threadId ??
        (await createThread({
          scopeKind: scope.scopeKind,
          itemId: scope.scopeKind === "item" ? scope.itemId : undefined,
        }));
      targetKey = id;
      if (activeKeyRef.current === originKey) {
        setSelected(id);
      }
      await sendMessage({
        threadId: id,
        text,
        clientRequestId: crypto.randomUUID(),
        activeContext: {
          route: pathname,
          viewLabel: activeViewLabel,
          selectedItemId: scope.scopeKind === "item" ? scope.itemId : undefined,
        },
      });
    } catch (error) {
      setDraftsByKey((current) =>
        current[targetKey] ? current : { ...current, [targetKey]: text },
      );
      toast.error(sendErrorText(error));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  function retryMessage(messageId: string) {
    const index = messages.findIndex((message) => message.id === messageId);
    if (index < 0 || messages[index]?.retryable === false) return;
    for (let i = index - 1; i >= 0; i -= 1) {
      const candidate = messages[i];
      if (candidate?.role !== "user") continue;
      const textPart = candidate.parts.find((part) => part.type === "text");
      if (textPart?.type === "text") {
        void submit(textPart.text);
      }
      return;
    }
  }

  const scopeLabel =
    scope.scopeKind === "item"
      ? t("scopeItemLabel", { title: scope.label })
      : t("scopeWorkspaceLabel");

  const contextBadges: AssistantContextBadge[] = [
    { id: "scope", label: scopeLabel },
    ...(activeViewLabel
      ? [{ id: "view", label: t("contextView", { view: activeViewLabel }) }]
      : []),
  ];

  const suggestions =
    messages.length === 0
      ? scope.scopeKind === "item"
        ? [t("suggestionItemSummarize"), t("suggestionItemMarkActive")]
        : [t("suggestionWorkspaceSummarize"), t("suggestionWorkspaceCreate")]
      : [];

  return (
    <AssistantPanel
      open={open}
      onOpenChange={onOpenChange}
      scopeLabel={scopeLabel}
      onResetScope={onResetScope}
      threads={threads.map((thread) => ({
        id: thread.threadId,
        title: thread.title || t("untitledThread"),
        updatedLabel: dateFormat.format(thread.lastMessageAt),
      }))}
      activeThreadId={threadId}
      onNewThread={() => setSelected(NEW_THREAD)}
      onSelectThread={setSelected}
      onRenameThread={(id, title) => {
        renameThread({ threadId: id, title: title.slice(0, 80) }).catch(() =>
          toast.error(t("renameError")),
        );
      }}
      onDeleteThread={(id) => {
        setDraftForKey(id, "");
        setSelected(NEW_THREAD);
        removeThread({ threadId: id }).catch(() =>
          toast.error(t("deleteError")),
        );
      }}
      composer={
        <AssistantComposer
          draft={draft}
          onDraftChange={(value) => setDraftForKey(draftKey, value)}
          onSend={(text) => void submit(text)}
          onStop={() => {
            if (!threadId) return;
            stopGeneration({ threadId }).catch(() =>
              toast.error(t("stopError")),
            );
          }}
          generating={generating}
          disabled={sending}
          contextBadges={contextBadges}
          suggestions={suggestions}
        />
      }
    >
      <AssistantThread
        threadId={threadId}
        messages={messages}
        emptyDescription={
          scope.scopeKind === "item"
            ? t("emptyItemDescription")
            : t("emptyWorkspaceDescription")
        }
        onRetryMessage={retryMessage}
        renderProposal={(proposalId) => {
          const proposal = proposalsById.get(proposalId);
          if (!proposal) return null;
          return (
            <ProposalCard
              proposal={proposal}
              onApply={async (id) => {
                try {
                  const res = await applyProposal({
                    proposalId: id as Id<"assistantProposals">,
                  });
                  if (res.status === "applied") {
                    toast.success(t("proposalAppliedToast"));
                  } else if (res.status === "outdated") {
                    toast.error(t("proposalOutdatedToast"));
                  } else if (res.status === "expired") {
                    toast.error(t("proposalExpiredToast"));
                  }
                } catch {
                  toast.error(t("proposalApplyError"));
                }
              }}
              onDismiss={async (id) => {
                try {
                  await dismissProposal({
                    proposalId: id as Id<"assistantProposals">,
                  });
                } catch {
                  toast.error(t("proposalDismissError"));
                }
              }}
              onUndo={async (id) => {
                try {
                  await undoProposal({
                    proposalId: id as Id<"assistantProposals">,
                  });
                  toast.success(t("proposalUndoneToast"));
                } catch {
                  toast.error(t("proposalUndoError"));
                }
              }}
            />
          );
        }}
      />
    </AssistantPanel>
  );
}
