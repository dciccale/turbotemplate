import type { UIMessage } from "@convex-dev/agent";
import type {
  AssistantMessage,
  AssistantPart,
  AssistantToolCall,
} from "./types";

export type AssistantRunSummary = {
  order: number;
  status: "running" | "completed" | "stopped" | "failed";
  committedDirectWrite?: boolean;
};

const DIRECT_WRITE_TOOLS = new Set(["createItem"]);

type ToolOutputEnvelope = {
  status?: unknown;
  count?: unknown;
  summary?: unknown;
  code?: unknown;
  proposalId?: unknown;
  data?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapToolPart(
  part: Record<string, unknown>,
  fallbackId: string,
): AssistantPart | null {
  const type = typeof part.type === "string" ? part.type : "";
  if (!type.startsWith("tool-")) return null;
  const toolName = type.slice("tool-".length);
  if (!toolName) return null;

  const toolCallId =
    typeof part.toolCallId === "string" ? part.toolCallId : fallbackId;
  const state = typeof part.state === "string" ? part.state : "input-available";

  if (state === "output-available" && isRecord(part.output)) {
    const envelope = part.output as ToolOutputEnvelope;
    if (
      envelope.status === "proposal" &&
      typeof envelope.proposalId === "string"
    ) {
      return {
        type: "proposal",
        id: toolCallId,
        proposalId: envelope.proposalId,
      };
    }

    let status: AssistantToolCall["status"] = "ok";
    if (envelope.status === "limited") status = "limited";
    else if (envelope.status === "empty") status = "empty";
    else if (envelope.status === "error") status = "error";

    return {
      type: "tool",
      id: toolCallId,
      call: {
        id: toolCallId,
        toolName,
        status,
        count: typeof envelope.count === "number" ? envelope.count : undefined,
        summary:
          typeof envelope.summary === "string" ? envelope.summary : undefined,
        errorCode:
          typeof envelope.code === "string" ? envelope.code : undefined,
        data: envelope.data,
      },
    };
  }

  if (state === "output-error") {
    return {
      type: "tool",
      id: toolCallId,
      call: {
        id: toolCallId,
        toolName,
        status: "error",
        errorCode: "TOOL_ERROR",
      },
    };
  }

  return {
    type: "tool",
    id: toolCallId,
    call: {
      id: toolCallId,
      toolName,
      status: "running",
    },
  };
}

function resolveStatus(
  message: UIMessage,
  runStatus: AssistantRunSummary["status"] | undefined,
): AssistantMessage["status"] {
  if (message.role === "user") return "complete";
  if (runStatus === "stopped") return "stopped";
  if (runStatus === "failed" || message.status === "failed") return "failed";
  if (
    runStatus === "running" ||
    message.status === "streaming" ||
    message.status === "pending"
  ) {
    return "streaming";
  }
  return "complete";
}

export function toAssistantMessages(
  uiMessages: readonly UIMessage[],
  runs: readonly AssistantRunSummary[],
): AssistantMessage[] {
  const runsByOrder = new Map<number, AssistantRunSummary>();
  for (const run of runs) {
    if (!runsByOrder.has(run.order)) {
      runsByOrder.set(run.order, run);
    }
  }

  const mapped: AssistantMessage[] = [];
  for (const [messageIndex, msg] of uiMessages.entries()) {
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const messageId =
      typeof msg.key === "string"
        ? msg.key
        : typeof msg.id === "string"
          ? msg.id
          : `${msg.role}-${messageIndex}`;
    const run = runsByOrder.get(msg.order);
    const status = resolveStatus(msg, run?.status);
    const parts: AssistantPart[] = [];

    const rawParts = Array.isArray(msg.parts) ? msg.parts : [];
    for (const [partIndex, rawPart] of rawParts.entries()) {
      if (!isRecord(rawPart)) continue;
      if (rawPart.type === "text" && typeof rawPart.text === "string") {
        if (!rawPart.text) continue;
        parts.push({
          type: "text",
          id: `${messageId}-text-${partIndex}`,
          text: rawPart.text,
          streaming: rawPart.state === "streaming",
        });
        continue;
      }
      const mappedTool = mapToolPart(rawPart, `${messageId}-tool-${partIndex}`);
      if (mappedTool) parts.push(mappedTool);
    }

    if (parts.length === 0 && typeof msg.text === "string" && msg.text.trim()) {
      parts.push({
        type: "text",
        id: `${messageId}-fallback-text`,
        text: msg.text,
        streaming: status === "streaming",
      });
    }

    if (parts.length === 0 && status === "complete") continue;
    const committedDirectWrite =
      Boolean(run?.committedDirectWrite) ||
      parts.some(
        (part) =>
          part.type === "tool" &&
          DIRECT_WRITE_TOOLS.has(part.call.toolName) &&
          part.call.status !== "error" &&
          part.call.status !== "running",
      );
    mapped.push({
      id: messageId,
      role: msg.role,
      status,
      ...(status === "failed" ? { retryable: !committedDirectWrite } : {}),
      parts,
    });
  }

  return mapped;
}
