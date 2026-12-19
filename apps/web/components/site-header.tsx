"use client";
import { parseLocale, product, publicPath } from "@turbotemplate/i18n";
import { AppLogo } from "@turbotemplate/ui/components/app-logo";
import { ThemeToggle } from "@turbotemplate/ui/components/theme-toggle";
import { Button, buttonVariants } from "@turbotemplate/ui/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@turbotemplate/ui/components/ui/sheet";
import { ArrowUpRight, Menu } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { repositoryUrl } from "@/lib/project";
import { GitHubIcon } from "./github-icon";
import { LanguageSwitcher } from "./language-switcher";

export function SiteHeader() {
  const t = useTranslations("marketing");
  const c = useTranslations("common");
  const locale = parseLocale(useLocale()) ?? "en";
  const [open, setOpen] = useState(false);
  const home = publicPath("/", locale, true);
  const links = [
    [t("features"), `${home}#features`],
    [t("getStarted"), `${home}#start`],
    [t("faq"), publicPath("/faq", locale)],
  ] as const;
  const navigation = links.map(([label, href]) => (
    <Link
      key={href}
      href={href}
      onClick={() => setOpen(false)}
      className="py-2 text-foreground/75 transition-colors hover:text-foreground"
    >
      {label}
    </Link>
  ));
  return (
    <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur-xl">
      <div className="marketing-container flex h-17 items-center justify-between gap-2 md:h-20">
        <Link
          href={home}
          className="flex min-w-0 max-[380px]:[&>span]:text-base max-[380px]:[&_svg]:w-6"
        >
          <AppLogo name={product.name} />
        </Link>
        <nav className="hidden items-center gap-9 text-sm font-medium lg:flex">
          {navigation}
        </nav>
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
          <LanguageSwitcher />
          <ThemeToggle label={c("theme")} />
          <a
            href={repositoryUrl}
            className={buttonVariants({ className: "ml-3 max-sm:hidden" })}
          >
            <GitHubIcon />
            {t("github")}
            <ArrowUpRight className="size-3.5 opacity-70" />
          </a>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger
              render={
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={c("menu")}
                  className="lg:hidden"
                />
              }
            >
              <Menu />
            </SheetTrigger>
            <SheetContent closeLabel={c("close")} className="p-6">
              <SheetTitle>
                <AppLogo name={product.name} />
              </SheetTitle>
              <nav className="flex flex-col gap-3 py-5 font-medium">
                {navigation}
              </nav>
              <a
                className={buttonVariants({ size: "lg" })}
                href={repositoryUrl}
              >
                <GitHubIcon />
                {t("viewGithub")}
              </a>
              <a
                className={buttonVariants({ variant: "outline", size: "lg" })}
                href={`/app?lang=${locale}`}
              >
                {c("openDemo")}
                <ArrowUpRight />
              </a>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
