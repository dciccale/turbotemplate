"use client";
import { product } from "@turbotemplate/i18n";
import { AppLogo } from "@turbotemplate/ui/components/app-logo";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
} from "@turbotemplate/ui/components/ui/sidebar";
import Link from "next/link";
import { NavMain } from "./nav-main";
import { NavUser } from "./nav-user";

export function AppSidebar() {
  return (
    <Sidebar>
      <SidebarHeader className="h-18 justify-center border-b px-5">
        <Link href="/" className="flex">
          <AppLogo name={product.name} />
        </Link>
      </SidebarHeader>
      <SidebarContent className="p-3">
        <NavMain />
      </SidebarContent>
      <SidebarFooter className="border-t p-3">
        <NavUser />
      </SidebarFooter>
    </Sidebar>
  );
}
