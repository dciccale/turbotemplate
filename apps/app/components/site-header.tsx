"use client";
import { ThemeToggle } from "@turbotemplate/ui/components/theme-toggle";
import { Separator } from "@turbotemplate/ui/components/ui/separator";
import { SidebarTrigger } from "@turbotemplate/ui/components/ui/sidebar";
import { useTranslations } from "next-intl";
import { AssistantHeaderSlot } from "@/components/features/app-shell-assistant-slot";

export function SiteHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  const t = useTranslations("common");
  return (
    <header className="sticky top-0 z-20 flex min-h-18 shrink-0 items-center border-b bg-card py-3">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="mx-2 data-vertical:self-center data-vertical:h-4"
        />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle ? (
            <p className="text-muted-foreground truncate text-sm">{subtitle}</p>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <AssistantHeaderSlot />
          <ThemeToggle label={t("theme")} />
        </div>
      </div>
    </header>
  );
}
