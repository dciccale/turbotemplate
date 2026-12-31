"use client";

import { Bubble, BubbleContent } from "@turbotemplate/ui/components/ui/bubble";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  Message,
  MessageContent,
} from "@turbotemplate/ui/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@turbotemplate/ui/components/ui/message-scroller";
import { Spinner } from "@turbotemplate/ui/components/ui/spinner";
import { ArrowDown, Copy, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef } from "react";
import { toast } from "sonner";
import { AssistantMarkdown } from "./assistant-markdown";
import { ToolTimeline } from "./tool-timeline";
import type {
  AssistantMessage,
  AssistantPart,
  AssistantToolCall,
} from "./types";

type PartGroup =
  | Exclude<AssistantPart, { type: "tool" }>
  | { type: "tools"; id: string; calls: AssistantToolCall[] };

function groupParts(parts: readonly AssistantPart[]): PartGroup[] {
  const groups: PartGroup[] = [];
  for (const part of parts) {
    if (part.type !== "tool") {
      groups.push(part);
      continue;
    }
    const last = groups.at(-1);
    if (last?.type === "tools") {
      last.calls.push(part.call);
    } else {
      groups.push({ type: "tools", id: part.id, calls: [part.call] });
    }
  }
  return groups;
}

function MessageParts({
  message,
  renderProposal,
}: {
  message: AssistantMessage;
  renderProposal: (proposalId: string) => ReactNode;
}) {
  if (message.role === "user") {
    const text = message.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    return (
      <Bubble align="end" variant="tinted" className="max-w-[90%]">
        <BubbleContent className="wrap-anywhere whitespace-pre-wrap">
          {text}
        </BubbleContent>
      </Bubble>
    );
  }

  return groupParts(message.parts).map((part) => {
    switch (part.type) {
      case "text":
        return (
          <AssistantMarkdown
            key={part.id}
            text={part.text}
            streaming={part.streaming && message.status === "streaming"}
          />
        );
      case "tools":
        return <ToolTimeline key={part.id} calls={part.calls} />;
      case "proposal":
        return (
          <div key={part.id} className="min-w-0">
            {renderProposal(part.proposalId)}
          </div>
        );
      default: {
        const exhaustive: never = part;
        return exhaustive;
      }
    }
  });
}

export function AssistantThread({
  threadId,
  messages,
  emptyDescription,
  renderProposal,
  onRetryMessage,
}: {
  threadId: string | null;
  messages: readonly AssistantMessage[];
  emptyDescription: string;
  renderProposal: (proposalId: string) => ReactNode;
  onRetryMessage: (messageId: string) => void;
}) {
  const t = useTranslations("assistant");
  const viewportRef = useRef<HTMLDivElement>(null);
  let lastReply: AssistantMessage | undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate?.role === "assistant" && candidate.status === "complete") {
      lastReply = candidate;
      break;
    }
  }

  function plainTextOf(message: AssistantMessage): string {
    return message.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n")
      .trim();
  }

  return (
    <MessageScrollerProvider
      key={threadId ?? "empty"}
      autoScroll
      defaultScrollPosition="end"
    >
      <MessageScroller>
        <MessageScrollerViewport
          ref={viewportRef}
          aria-label={t("conversationRegion")}
          className="outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <MessageScrollerContent
            role="none"
            aria-live="off"
            className="gap-5 px-4 pt-4 pb-16"
          >
            {messages.length === 0 && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {emptyDescription}
              </p>
            )}
            {messages.map((message) => {
              const copyableText =
                message.role === "assistant" && message.status === "complete"
                  ? plainTextOf(message)
                  : "";
              const hasRunningTool = message.parts.some(
                (part) =>
                  part.type === "tool" && part.call.status === "running",
              );

              return (
                <MessageScrollerItem key={message.id} messageId={message.id}>
                  <Message align={message.role === "user" ? "end" : "start"}>
                    <MessageContent>
                      <p
                        className={
                          message.role === "user"
                            ? "self-end text-xs font-medium text-muted-foreground"
                            : "text-xs font-medium text-brand-ink"
                        }
                      >
                        {message.role === "user" ? t("you") : t("title")}
                      </p>
                      <MessageParts
                        message={message}
                        renderProposal={renderProposal}
                      />
                      {message.status === "streaming" && !hasRunningTool && (
                        <p className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Spinner className="size-3.5" />
                          {t("thinking")}
                        </p>
                      )}
                      {message.status === "stopped" && (
                        <p className="text-xs text-muted-foreground">
                          {t("stopped")}
                        </p>
                      )}
                      {message.status === "failed" && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5">
                          <p className="text-xs text-destructive">
                            {message.retryable === false
                              ? t("turnFailedAfterWrite")
                              : t("turnFailed")}
                          </p>
                          {message.retryable !== false && (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => onRetryMessage(message.id)}
                            >
                              <RotateCcw
                                className="size-3"
                                aria-hidden="true"
                              />
                              {t("retry")}
                            </Button>
                          )}
                        </div>
                      )}
                      {copyableText ? (
                        <div className="flex items-center gap-1 pt-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              void navigator.clipboard.writeText(copyableText);
                              toast.success(t("copied"));
                            }}
                          >
                            <Copy className="size-3" aria-hidden="true" />
                            {t("copy")}
                          </Button>
                        </div>
                      ) : null}
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              );
            })}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton
          behavior="auto"
          className="whitespace-nowrap"
          onClick={() => viewportRef.current?.focus({ preventScroll: true })}
        >
          <ArrowDown className="size-3.5" aria-hidden="true" />
          {t("jumpToLatest")}
        </MessageScrollerButton>
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {lastReply ? <span key={lastReply.id}>{t("replyReady")}</span> : null}
        </div>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
