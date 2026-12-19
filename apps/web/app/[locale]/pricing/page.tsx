import { parseLocale } from "@turbotemplate/i18n";
import { buttonVariants } from "@turbotemplate/ui/components/ui/button";
import { Check } from "lucide-react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { pageMetadata } from "@/i18n/metadata";
export const generateMetadata = () => pageMetadata("/pricing");
export default async function PricingPage() {
  const [t, c, language, format] = await Promise.all([
    getTranslations("marketing"),
    getTranslations("common"),
    getLocale(),
    getFormatter(),
  ]);
  const locale = parseLocale(language) ?? "en";
  const plans = [
    {
      id: "starter",
      name: "Starter",
      features: ["pages", "ui", "languagesTitle"],
    },
    {
      id: "pro",
      name: "Pro",
      features: ["authTitle", "dataTitle", "billingTitle"],
    },
    {
      id: "teams",
      name: "Teams",
      features: ["sharedTitle", "pipelines", "providers"],
    },
  ] as const;
  return (
    <main className="marketing-container py-20 lg:py-28">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="section-title">{t("pricingTitle")}</h1>
        <p className="mt-3 text-muted-foreground">{t("pricingDescription")}</p>
      </div>
      <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {plans.map((plan) => (
          <div
            key={plan.id}
            className={`relative flex flex-col rounded-xl border bg-card p-7 shadow-panel ${plan.id === "pro" ? "ring-2 ring-brand" : ""}`}
          >
            {plan.id === "pro" ? (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs text-primary-foreground">
                {t("popular")}
              </span>
            ) : null}
            <h2 className="text-lg font-semibold">{plan.name}</h2>
            <p className="text-sm text-muted-foreground">{t(plan.id)}</p>
            <div className="mt-3 text-3xl font-semibold">
              {format.number(0, { style: "currency", currency: "USD" })}
            </div>
            <ul className="mt-5 mb-8 flex-1 space-y-3 text-sm text-muted-foreground">
              {plan.features.map((key) => (
                <li key={key} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-brand-ink" />
                  {t(key)}
                </li>
              ))}
            </ul>
            <a
              className={buttonVariants({
                size: "lg",
                variant: plan.id === "pro" ? "default" : "outline",
              })}
              href={`/app?lang=${locale}`}
            >
              {c("openDemo")}
            </a>
          </div>
        ))}
      </div>
    </main>
  );
}
