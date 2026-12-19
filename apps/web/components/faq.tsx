import { product } from "@turbotemplate/i18n";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@turbotemplate/ui/components/ui/accordion";
import { getTranslations } from "next-intl/server";

export async function Faq({ standalone = false }: { standalone?: boolean }) {
  const t = await getTranslations("marketing");
  const Heading = standalone ? "h1" : "h2";
  return (
    <section
      id="faq"
      className="marketing-container grid scroll-mt-20 gap-10 py-20 lg:grid-cols-[2fr_3fr] lg:py-28"
    >
      <div>
        <p className="section-label">{t("faq")}</p>
        <Heading className="section-title mt-5">{t("faqTitle")}</Heading>
      </div>
      <Accordion className="border-y">
        {([1, 2, 3, 4, 5, 6] as const).map((index) => (
          <AccordionItem key={index}>
            <AccordionTrigger className="items-center gap-4 py-5 text-base tracking-tight hover:no-underline hover:text-brand-ink">
              {t(`q${index}`, { brand: product.name })}
            </AccordionTrigger>
            <AccordionContent className="max-w-prose pb-6 leading-relaxed text-muted-foreground">
              {t(`a${index}`)}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
