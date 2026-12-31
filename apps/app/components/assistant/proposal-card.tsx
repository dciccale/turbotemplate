"use client";

import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import { Check, RotateCcw, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { AssistantProposalView } from "./types";

export function ProposalCard({
  proposal,
  onApply,
  onDismiss,
  onUndo,
}: {
  proposal: AssistantProposalView;
  onApply: (proposalId: string) => Promise<void>;
  onDismiss: (proposalId: string) => Promise<void>;
  onUndo: (proposalId: string) => Promise<void>;
}) {
  const t = useTranslations("assistant");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  function fieldLabel(field: "title" | "notes" | "status" | "priority") {
    switch (field) {
      case "title":
        return t("fieldTitle");
      case "notes":
        return t("fieldNotes");
      case "status":
        return t("fieldStatus");
      case "priority":
        return t("fieldPriority");
      default: {
        const exhaustive: never = field;
        return exhaustive;
      }
    }
  }

  if (proposal.status === "applied") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 text-foreground">
          <Check className="size-3.5 text-success" aria-hidden="true" />
          <span className="font-medium">
            {proposal.operationKind === "delete"
              ? t("proposalDeleted", { title: proposal.before.title })
              : t("proposalApplied", { title: proposal.before.title })}
          </span>
        </div>
        {proposal.canUndo && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => void run(() => onUndo(proposal.id))}
          >
            <RotateCcw className="size-3" aria-hidden="true" />
            {t("undo")}
          </Button>
        )}
      </div>
    );
  }

  const isDelete = proposal.operationKind === "delete";
  const isReady = proposal.status === "ready";

  return (
    <div className="space-y-3 rounded-xl border bg-card p-3.5 text-card-foreground shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={isDelete ? "destructive" : "secondary"}>
              {isDelete ? t("proposalKindDelete") : t("proposalKindUpdate")}
            </Badge>
            {!isReady && (
              <Badge variant="outline">
                {proposal.status === "dismissed"
                  ? t("proposalDismissed")
                  : proposal.status === "outdated"
                    ? t("proposalOutdated")
                    : t("proposalExpired")}
              </Badge>
            )}
          </div>
          <p className="text-sm font-medium wrap-anywhere">
            {proposal.before.title}
          </p>
          {proposal.rationale ? (
            <p className="text-xs text-muted-foreground">
              {proposal.rationale}
            </p>
          ) : null}
        </div>
      </div>

      {isDelete ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          {t("proposalDeleteWarning")}
        </p>
      ) : (
        <dl className="space-y-1.5 rounded-lg border bg-muted/40 p-2.5 text-xs">
          {proposal.changes.map((change) => (
            <div key={change.field} className="grid gap-0.5">
              <dt className="font-medium text-muted-foreground">
                {fieldLabel(change.field)}
              </dt>
              <dd className="flex flex-wrap items-baseline gap-1.5 wrap-anywhere">
                <span className="text-muted-foreground line-through">
                  {change.before || t("emptyValue")}
                </span>
                <span aria-hidden="true">→</span>
                <span className="font-medium text-foreground">
                  {change.after || t("emptyValue")}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {isReady && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => onDismiss(proposal.id))}
          >
            <X className="size-3.5" aria-hidden="true" />
            {t("dismiss")}
          </Button>
          <Button
            type="button"
            variant={isDelete ? "destructive" : "default"}
            size="sm"
            disabled={busy}
            onClick={() => void run(() => onApply(proposal.id))}
          >
            {isDelete ? (
              <Trash2 className="size-3.5" aria-hidden="true" />
            ) : (
              <Check className="size-3.5" aria-hidden="true" />
            )}
            {isDelete ? t("confirmDelete") : t("apply")}
          </Button>
        </div>
      )}
    </div>
  );
}
