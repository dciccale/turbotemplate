"use client";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@turbotemplate/ui/components/ui/sidebar";
import { CreditCard, LayoutDashboard, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { optionalNavPages } from "@/components/features/nav-feature-links";

const basePages = [
  ["dashboard", "/", LayoutDashboard],
  ...optionalNavPages,
  ["billing", "/billing", CreditCard],
  ["settings", "/settings", Settings],
] as const;

export function NavMain() {
  const t = useTranslations("common");
  const path = usePathname().replace(/^\/app(?=\/|$)/, "") || "/";
  const { setOpenMobile } = useSidebar();
  return (
    <nav>
      <SidebarMenu>
        {basePages.map(([key, href, Icon]) => {
          const active = path === href || path.startsWith(`${href}/`);
          return (
            <SidebarMenuItem key={href}>
              <SidebarMenuButton
                className="h-10 gap-3 px-3 text-muted-foreground data-active:bg-brand/10 data-active:text-brand-ink"
                isActive={active}
                render={
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpenMobile(false)}
                  />
                }
              >
                <Icon />
                <span>{t(key)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </nav>
  );
}
