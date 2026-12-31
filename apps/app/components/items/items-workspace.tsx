"use client";

import { api } from "@turbotemplate/backend/api";
import type { Doc } from "@turbotemplate/backend/dataModel";
import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@turbotemplate/ui/components/ui/card";
import { Input } from "@turbotemplate/ui/components/ui/input";
import { Label } from "@turbotemplate/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@turbotemplate/ui/components/ui/select";
import { Textarea } from "@turbotemplate/ui/components/ui/textarea";
import { useMutation, useQuery } from "convex/react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useOptionalAssistantScopeOpener } from "@/components/features/app-shell-assistant-slot";

type ItemStatus = Doc<"items">["status"];
type ItemPriority = Doc<"items">["priority"];

export function ItemsWorkspace() {
  const t = useTranslations("items");
  const openAssistantWithScope = useOptionalAssistantScopeOpener();
  const titleId = useId();
  const notesId = useId();

  const page = useQuery(api.items.list, { limit: 50 });
  const createItem = useMutation(api.items.create);
  const updateItem = useMutation(api.items.update);
  const removeItem = useMutation(api.items.remove);
  const seedDemo = useMutation(api.items.seedDemo);

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [priority, setPriority] = useState<ItemPriority>("medium");
  const [submitting, setSubmitting] = useState(false);

  const items = page?.items ?? [];

  const statusLabels: Record<ItemStatus, string> = {
    draft: t("statusDraft"),
    active: t("statusActive"),
    done: t("statusDone"),
  };

  const priorityLabels: Record<ItemPriority, string> = {
    low: t("priorityLow"),
    medium: t("priorityMedium"),
    high: t("priorityHigh"),
  };

  const priorityItems = (["low", "medium", "high"] as const).map((value) => ({
    value,
    label: priorityLabels[value],
  }));

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await createItem({
        title: trimmed,
        notes: notes.trim(),
        priority,
        status: "draft",
      });
      setTitle("");
      setNotes("");
      toast.success(t("created"));
    } catch {
      toast.error(t("createError"));
    } finally {
      setSubmitting(false);
    }
  }

  async function cycleStatus(item: {
    id: string;
    status: ItemStatus;
    revision: number;
  }) {
    const next: ItemStatus =
      item.status === "draft"
        ? "active"
        : item.status === "active"
          ? "done"
          : "draft";
    try {
      await updateItem({
        itemId: item.id,
        status: next,
        expectedRevision: item.revision,
      });
    } catch {
      toast.error(t("updateError"));
    }
  }

  async function handleDelete(item: { id: string; revision: number }) {
    try {
      await removeItem({ itemId: item.id, expectedRevision: item.revision });
      toast.success(t("deleted"));
    } catch {
      toast.error(t("deleteError"));
    }
  }

  return (
    <div className="mx-4 space-y-6 lg:mx-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("newTitle")}</CardTitle>
          <CardDescription>{t("newDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
              <div className="grid gap-2">
                <Label htmlFor={titleId}>{t("fieldTitle")}</Label>
                <Input
                  id={titleId}
                  value={title}
                  onChange={(event) => setTitle(event.currentTarget.value)}
                  placeholder={t("titlePlaceholder")}
                  maxLength={140}
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("fieldPriority")}</Label>
                <Select
                  value={priority}
                  items={priorityItems}
                  onValueChange={(value) => {
                    if (
                      value === "low" ||
                      value === "medium" ||
                      value === "high"
                    ) {
                      setPriority(value);
                    }
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {priorityItems.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor={notesId}>{t("fieldNotes")}</Label>
              <Textarea
                id={notesId}
                value={notes}
                onChange={(event) => setNotes(event.currentTarget.value)}
                placeholder={t("notesPlaceholder")}
                rows={2}
                maxLength={4000}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={submitting || !title.trim()}>
                <Plus className="size-4" aria-hidden="true" />
                {t("createButton")}
              </Button>
              {items.length === 0 && page !== undefined ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void seedDemo().catch(() => toast.error(t("createError")));
                  }}
                >
                  {t("seedDemo")}
                </Button>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-3">
        {items.length === 0 && page !== undefined ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {t("empty")}
            </CardContent>
          </Card>
        ) : (
          items.map((item) => (
            <Card key={item.id}>
              <CardContent className="flex flex-wrap items-start justify-between gap-4 py-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{item.title}</h3>
                    <Badge variant="secondary">
                      {statusLabels[item.status]}
                    </Badge>
                    <Badge variant="outline">
                      {priorityLabels[item.priority]}
                    </Badge>
                  </div>
                  {item.notes ? (
                    <p className="text-sm text-muted-foreground">
                      {item.notes}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {openAssistantWithScope ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        openAssistantWithScope({
                          scopeKind: "item",
                          itemId: item.id,
                          label: item.title,
                        })
                      }
                    >
                      <Sparkles
                        className="size-3.5 text-brand-ink"
                        aria-hidden="true"
                      />
                      {t("askAboutItem")}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void cycleStatus(item)}
                  >
                    {t("cycleStatus")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("deleteItem")}
                    onClick={() => void handleDelete(item)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
