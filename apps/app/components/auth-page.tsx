"use client";
import { product } from "@turbotemplate/i18n";
import { AppLogo } from "@turbotemplate/ui/components/app-logo";
import { ThemeToggle } from "@turbotemplate/ui/components/theme-toggle";
import { useTranslations } from "next-intl";
import { AuthPanel } from "./auth-panel";
import { LanguageSwitcher } from "./language-switcher";

export function AuthPage({ mode }: { mode: "sign-in" | "sign-up" }) {
  const t = useTranslations("common");
  return (
    <main className="flex min-h-svh flex-col">
      <header className="flex items-center justify-between border-b px-6 py-4 lg:px-10">
        <a className="flex" href={process.env.NEXT_PUBLIC_MARKETING_URL || "/"}>
          <AppLogo name={product.name} />
        </a>
        <ThemeToggle label={t("theme")} />
      </header>
      <div className="m-auto w-full max-w-md space-y-8 px-4 py-10">
        <AuthPanel mode={mode} />
        <LanguageSwitcher />
      </div>
    </main>
  );
}
