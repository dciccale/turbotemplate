"use client";

import { Spinner } from "@turbotemplate/ui/components/ui/spinner";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@turbotemplate/ui/components/ui/trace";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  ListChecks,
  PlusCircle,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { AssistantToolCall } from "./types";

function ToolGlyph({
  toolName,
  status,
}: Pick<AssistantToolCall, "toolName" | "status">) {
  if (status === "running") return <Spinner className="size-3.5" />;
  if (status === "error")
    return <AlertCircle className="size-3.5 text-destructive" />;
  switch (toolName) {
    case "listItems":
    case "summarizeItems":
      return <ListChecks className="size-3.5" />;
    case "getItem":
      return <FileText className="size-3.5" />;
    case "createItem":
      return <PlusCircle className="size-3.5" />;
    case "proposeItemUpdate":
    case "proposeItemDelete":
      return <Sparkles className="size-3.5" />;
    default:
      return <CheckCircle2 className="size-3.5" />;
  }
}

export function ToolTimeline({
  calls,
}: {
  calls: readonly AssistantToolCall[];
}) {
  const t = useTranslations("assistant");

  function toolLabel(call: AssistantToolCall): string {
    const running = call.status === "running";
    switch (call.toolName) {
      case "listItems":
        return running ? t("toolListingItems") : t("toolListedItems");
      case "getItem":
        return running ? t("toolReadingItem") : t("toolReadItem");
      case "summarizeItems":
        return running ? t("toolSummarizingItems") : t("toolSummarizedItems");
      case "createItem":
        return running ? t("toolCreatingItem") : t("toolCreatedItem");
      case "proposeItemUpdate":
        return running ? t("toolPreparingUpdate") : t("toolPreparedUpdate");
      case "proposeItemDelete":
        return running ? t("toolPreparingDelete") : t("toolPreparedDelete");
      default:
        return running ? t("toolRunningGeneric") : t("toolDoneGeneric");
    }
  }

  function statusSummary(call: AssistantToolCall): string | null {
    if (call.status === "running") return null;
    if (call.status === "error") return t("toolFailed");
    if (call.status === "empty") return t("toolEmpty");
    if (call.summary) return call.summary;
    if (call.count !== undefined) {
      return t("toolCount", { count: call.count });
    }
    return null;
  }

  return (
    <Trace className="rounded-lg border bg-muted/40 px-3 py-2">
      {calls.map((call) => {
        const detail = statusSummary(call);
        const hasBody = call.data !== undefined && call.status !== "running";
        const line = (
          <TraceLine
            status={
              call.status === "running"
                ? "running"
                : call.status === "error"
                  ? "error"
                  : undefined
            }
          >
            <TraceIcon>
              <ToolGlyph toolName={call.toolName} status={call.status} />
            </TraceIcon>
            <TraceTitle>{toolLabel(call)}</TraceTitle>
            {detail ? <TraceDescription>{detail}</TraceDescription> : null}
          </TraceLine>
        );

        if (!hasBody) {
          return <div key={call.id}>{line}</div>;
        }

        return (
          <TraceCollapsible key={call.id}>
            <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
            <TraceCollapsibleContent>
              <pre className="max-h-40 overflow-auto rounded bg-background/80 p-2 font-mono text-[11px] leading-snug">
                {JSON.stringify(call.data, null, 2)}
              </pre>
            </TraceCollapsibleContent>
          </TraceCollapsible>
        );
      })}
    </Trace>
  );
}
