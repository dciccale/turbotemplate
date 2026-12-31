import type { Doc } from "@turbotemplate/backend/dataModel";

export type AssistantScopeTarget =
  | { scopeKind: "workspace"; label?: string }
  | { scopeKind: "item"; itemId: string; label: string };

export type AssistantContextBadge = {
  id: string;
  label: string;
};

export type AssistantThreadSummary = {
  id: string;
  title: string;
  updatedLabel: string;
};

export type AssistantToolCall = {
  id: string;
  toolName: string;
  status: "running" | "ok" | "limited" | "empty" | "error";
  count?: number;
  summary?: string;
  errorCode?: string;
  data?: unknown;
};

export type AssistantPart =
  | { type: "text"; id: string; text: string; streaming: boolean }
  | { type: "tool"; id: string; call: AssistantToolCall }
  | { type: "proposal"; id: string; proposalId: string };

export type AssistantMessage = {
  id: string;
  role: "user" | "assistant";
  status: "streaming" | "complete" | "stopped" | "failed";
  retryable?: boolean;
  parts: AssistantPart[];
};

export type AssistantProposalView = {
  id: string;
  threadId: string;
  toolCallId: string;
  targetItemId: string;
  operationKind: "update" | "delete";
  before: {
    id: string;
    title: string;
    notes: string;
    status: Doc<"items">["status"];
    priority: Doc<"items">["priority"];
    revision: number;
  };
  after: {
    id: string;
    title: string;
    notes: string;
    status: Doc<"items">["status"];
    priority: Doc<"items">["priority"];
    revision: number;
  } | null;
  changes: Array<{
    field: "title" | "notes" | "status" | "priority";
    before: string;
    after: string;
  }>;
  baseRevision: number;
  rationale: string | null;
  status: "ready" | "applied" | "dismissed" | "outdated" | "expired";
  canUndo: boolean;
};

export function scopeKeyForTarget(target: AssistantScopeTarget): string {
  return target.scopeKind === "item" ? `item:${target.itemId}` : "workspace";
}
