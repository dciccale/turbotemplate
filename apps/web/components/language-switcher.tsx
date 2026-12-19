"use client";
import {
  localeNames,
  locales,
  parseLocale,
  publicPath,
  publicRoute,
} from "@turbotemplate/i18n";
import { writeBrowserPreference } from "@turbotemplate/i18n/browser";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from "@turbotemplate/ui/components/ui/dropdown-menu";
import { Check, ChevronDown, Globe } from "lucide-react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

export function LanguageSwitcher() {
  const locale = parseLocale(useLocale()) ?? "en";
  const route = publicRoute(usePathname())?.route ?? "/";
  const [suffix, setSuffix] = useState("");
  const t = useTranslations("common");
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) setSuffix(window.location.search + window.location.hash);
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            className="gap-1.5 px-2 text-xs uppercase"
            aria-label={t("language")}
          />
        }
      >
        <Globe aria-hidden="true" />
        {locale}
        <ChevronDown className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-40"
        aria-label={t("language")}
      >
        {locales.map((language) => (
          <DropdownMenuLinkItem
            key={language}
            onClick={() =>
              writeBrowserPreference({ source: "visitor", locale: language })
            }
            href={`/language?locale=${language}&next=${encodeURIComponent(publicPath(route, language, true) + suffix)}`}
            hrefLang={language}
            lang={language}
            aria-current={language === locale ? "true" : undefined}
            className="justify-between px-3 py-2"
          >
            {localeNames[language]}
            {language === locale ? <Check aria-hidden="true" /> : null}
          </DropdownMenuLinkItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
