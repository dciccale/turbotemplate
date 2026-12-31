"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { ConnectConsent } from "@/components/mcp/connect-consent";

function ConnectContent() {
  const params = useSearchParams();
  return <ConnectConsent request={params.get("request")} />;
}

export default function ConnectPage() {
  const t = useTranslations("mcp");
  return (
    <AppShell title={t("connectTitle")}>
      <Suspense fallback={null}>
        <ConnectContent />
      </Suspense>
    </AppShell>
  );
}
