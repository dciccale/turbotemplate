"use client";
import {
  SidebarInset,
  SidebarProvider,
} from "@turbotemplate/ui/components/ui/sidebar";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <SidebarProvider
      labels={{
        toggle: t("sidebar"),
        title: t("navigation"),
        description: t("navigation"),
        close: t("close"),
      }}
      className="**:data-[slot=sidebar-inner]:bg-card"
    >
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <SiteHeader title={title} subtitle={subtitle} />
        <div className="@container/main mx-auto flex w-full max-w-[90rem] flex-col gap-6 py-6 lg:py-8">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
