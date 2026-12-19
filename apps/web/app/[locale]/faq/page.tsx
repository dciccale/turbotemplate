import { Faq } from "@/components/faq";
import { pageMetadata } from "@/i18n/metadata";
export const generateMetadata = () => pageMetadata("/faq");
export default function FaqPage() {
  return (
    <main>
      <Faq standalone />
    </main>
  );
}
