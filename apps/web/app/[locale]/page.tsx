import { buttonVariants } from "@turbotemplate/ui/components/ui/button";
import {
  ArrowUpRight,
  Blocks,
  CreditCard,
  Database,
  Globe2,
  Layers3,
  LockKeyhole,
} from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { Faq } from "@/components/faq";
import { GitHubIcon } from "@/components/github-icon";
import { Quickstart } from "@/components/quickstart";
import { StackIllustration } from "@/components/stack-illustration";
import { StackStrip } from "@/components/stack-strip";
import { pageMetadata } from "@/i18n/metadata";
import { repositoryUrl } from "@/lib/project";

export const generateMetadata = () => pageMetadata("/");
const features = [
  ["shared", Layers3, "Turborepo + Bun"],
  ["ready", Blocks, "shadcn/ui + Base UI"],
  ["auth", LockKeyhole, "Clerk"],
  ["data", Database, "Convex"],
  ["billing", CreditCard, "Stripe + React Email"],
  ["languages", Globe2, "next-intl"],
] as const;

export default async function Home() {
  const [t, c, locale] = await Promise.all([
    getTranslations("marketing"),
    getTranslations("common"),
    getLocale(),
  ]);
  return (
    <main>
      <section className="overflow-hidden">
        <div className="marketing-container grid items-center gap-4 pt-14 pb-6 sm:pt-20 md:grid-cols-[1.05fr_1fr] md:gap-0 md:py-12 lg:py-14">
          <div className="relative z-10">
            <p className="flex items-center gap-3 font-mono text-[11px] font-medium tracking-[0.095em] text-muted-foreground uppercase">
              <span className="ml-1 size-2 rounded-full bg-brand ring-4 ring-brand/15" />
              {t("badge")}
            </p>
            <h1 className="mt-6 text-[clamp(2.25rem,11.3vw,5.25rem)] leading-[1.01] font-[610] tracking-[-0.058em] md:text-[clamp(2.75rem,5.65vw,5.25rem)]">
              {t("heroLead")}
              <br />
              <span className="text-brand">{t("heroAccent")}</span>
            </h1>
            <p className="mt-6 max-w-[28rem] text-pretty text-base leading-relaxed tracking-[-0.015em] text-muted-foreground lg:text-lg">
              {t("homeDescription")}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a
                className={buttonVariants({
                  size: "lg",
                  className: "max-[380px]:px-3 max-[380px]:text-xs",
                })}
                href={repositoryUrl}
              >
                <GitHubIcon className="size-[18px]" />
                {t("getTemplate")}
              </a>
              <a
                className={buttonVariants({
                  variant: "outline",
                  size: "lg",
                  className:
                    "border-input bg-card shadow-xs max-[380px]:px-3 max-[380px]:text-xs",
                })}
                href={`/app?lang=${locale}`}
              >
                {c("openDemo")}
                <ArrowUpRight />
              </a>
            </div>
          </div>
          <div className="mx-auto w-full max-w-[30rem] md:-mx-[5%] md:w-[110%] md:max-w-none">
            <StackIllustration />
          </div>
        </div>
      </section>
      <StackStrip label={t("stackLabel")} />
      <section
        id="features"
        className="marketing-container scroll-mt-14 py-20 lg:py-28"
      >
        <p className="section-label">{t("included")}</p>
        <h2 className="section-title mt-5">{t("featuresHeading")}</h2>
        <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {features.map(([key, Icon, tech]) => (
            <article key={key} className="flex flex-col bg-card p-7 lg:p-9">
              <Icon className="size-6 text-brand-ink" strokeWidth={1.6} />
              <h3 className="mt-8 text-xl font-semibold tracking-tight">
                {t(`${key}Title`)}
              </h3>
              <p className="mt-3 mb-8 text-[15px] leading-relaxed text-muted-foreground">
                {t(`${key}Description`)}
              </p>
              <span className="mt-auto font-mono text-xs text-muted-foreground">
                {tech}
              </span>
            </article>
          ))}
        </div>
      </section>
      <section
        id="start"
        className="scroll-mt-16 border-y bg-terminal text-white"
      >
        <div className="marketing-container grid items-center gap-10 py-16 lg:grid-cols-[2fr_3fr] lg:gap-20 lg:py-24">
          <div>
            <p className="section-label text-white/70">{t("startLabel")}</p>
            <h2 className="section-title mt-5">{t("startTitle")}</h2>
            <p className="mt-5 max-w-sm leading-relaxed text-white/70">
              {t("startDescription")}
            </p>
            <a
              href={`${repositoryUrl}#readme`}
              className="mt-6 inline-flex items-center gap-2 text-sm font-medium hover:underline"
            >
              {t("readGuide")}
              <ArrowUpRight className="size-4" />
            </a>
          </div>
          <Quickstart />
        </div>
      </section>
      <Faq />
    </main>
  );
}
