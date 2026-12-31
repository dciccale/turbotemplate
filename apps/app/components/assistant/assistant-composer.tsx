"use client";

import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@turbotemplate/ui/components/ui/input-group";
import { ArrowUp, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AssistantContextBadge } from "./types";

export function AssistantComposer({
  draft,
  onDraftChange,
  onSend,
  onStop,
  generating,
  disabled,
  contextBadges,
  suggestions,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  generating: boolean;
  disabled: boolean;
  contextBadges: readonly AssistantContextBadge[];
  suggestions: readonly string[];
}) {
  const t = useTranslations("assistant");

  function handleSubmit() {
    const trimmed = draft.trim();
    if (!trimmed || generating || disabled) return;
    onSend(trimmed);
  }

  return (
    <div className="space-y-2.5">
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((suggestion) => (
            <Button
              key={suggestion}
              type="button"
              variant="outline"
              size="xs"
              className="h-auto py-1 text-left whitespace-normal"
              disabled={generating || disabled}
              onClick={() => onSend(suggestion)}
            >
              {suggestion}
            </Button>
          ))}
        </div>
      )}

      {contextBadges.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {contextBadges.map((badge) => (
            <Badge
              key={badge.id}
              variant="secondary"
              className="max-w-full truncate text-[11px] font-normal"
            >
              {badge.label}
            </Badge>
          ))}
        </div>
      )}

      <InputGroup className="rounded-xl bg-background">
        <InputGroupTextarea
          aria-label={t("composerLabel")}
          placeholder={t("composerPlaceholder")}
          value={draft}
          rows={2}
          disabled={disabled}
          onChange={(event) => onDraftChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              handleSubmit();
            }
          }}
        />
        <InputGroupAddon align="block-end">
          <span className="text-[11px] text-muted-foreground">
            {t("composerHint")}
          </span>
          {generating ? (
            <InputGroupButton
              variant="destructive"
              size="sm"
              aria-label={t("stop")}
              onClick={onStop}
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" />
              {t("stop")}
            </InputGroupButton>
          ) : (
            <InputGroupButton
              variant="default"
              size="icon-sm"
              aria-label={t("send")}
              disabled={!draft.trim() || disabled}
              onClick={handleSubmit}
            >
              <ArrowUp className="size-4" aria-hidden="true" />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
