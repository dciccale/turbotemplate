import { parseLocale, product, publicPath } from "@turbotemplate/i18n";
import { AppLogo } from "@turbotemplate/ui/components/app-logo";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { repositoryUrl } from "@/lib/project";
import { GitHubIcon } from "./github-icon";
export async function SiteFooter() {
  const [t, language] = await Promise.all([
    getTranslations("marketing"),
    getLocale(),
  ]);
  const locale = parseLocale(language) ?? "en";
  return (
    <footer className="mt-auto border-t">
      <div className="marketing-container flex flex-col gap-6 py-10 md:flex-row md:items-center md:justify-between">
        <Link href={publicPath("/", locale, true)}>
          <AppLogo name={product.name} />
        </Link>
        <nav className="flex flex-wrap items-center gap-6 text-sm text-muted-foreground [&>a:hover]:text-foreground">
          <Link href={publicPath("/pricing", locale)}>{t("pricing")}</Link>
          <Link href={publicPath("/faq", locale)}>{t("faq")}</Link>
          <a href={repositoryUrl} className="flex items-center gap-2">
            <GitHubIcon />
            {t("github")}
          </a>
        </nav>
        <p className="text-xs text-muted-foreground">
          {t("rights", {
            year: new Date().getUTCFullYear(),
            brand: product.name,
          })}
        </p>
      </div>
    </footer>
  );
}
