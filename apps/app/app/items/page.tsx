"use client";

import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { ItemsWorkspace } from "@/components/items/items-workspace";

export default function ItemsPage() {
  const t = useTranslations("items");
  return (
    <AppShell title={t("title")} subtitle={t("description")}>
      <ItemsWorkspace />
    </AppShell>
  );
}
