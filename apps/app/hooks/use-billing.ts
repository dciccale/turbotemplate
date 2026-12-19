"use client";

import { api } from "@turbotemplate/backend/api";
import {
  isManagedSubscriptionStatus,
  selectSubscription,
} from "@turbotemplate/backend/billing";
import { parseLocale } from "@turbotemplate/i18n";
import { useAction, useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState } from "react";
import { toast } from "sonner";

// The backend returns catalog order and newest invoices first. Each request
// can fail independently, and an older response must never replace a refresh.
function useBillingList<T>(load: () => Promise<T[]>, revision: number) {
  const [result, setResult] = useState<{
    items: T[];
    revision: number;
    failed: boolean;
  }>();
  useEffect(() => {
    let current = true;
    void load().then(
      (items) => {
        if (current) setResult({ items, revision, failed: false });
      },
      () => {
        if (current) setResult({ items: [], revision, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [load, revision]);
  return {
    items: result?.items ?? [],
    loading: result?.revision !== revision,
    failed: result?.revision === revision && result.failed,
  };
}

function returnUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("checkout");
  return url.toString();
}

export function useBilling() {
  const t = useTranslations("billing");
  const locale = parseLocale(useLocale()) ?? "en";
  const subscriptions = useQuery(
    api.stripe.listSubscriptionsForCurrentUser,
    {},
  );
  const [revision, refresh] = useReducer((value) => value + 1, 0);
  const products = useBillingList(
    useAction(api.stripe.listAvailableProducts),
    revision,
  );
  const invoices = useBillingList(
    useAction(api.stripe.listInvoicesForCurrentUser),
    revision,
  );
  const openPortal = useAction(
    api.stripe.createCustomerPortalSessionForCurrentUser,
  );
  const cancel = useAction(api.stripe.cancelSubscriptionForCurrentUser);
  const getInvoice = useAction(api.stripe.getInvoiceDownloadLink);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<
    string | null
  >(null);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [cancelingNow, setCancelingNow] = useState(false);

  const checkout = useSearchParams().get("checkout");
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (handled.current === checkout) return;
    handled.current = checkout;
    if (!checkout) return;
    if (checkout === "success") {
      toast.success(t("checkoutComplete"));
      refresh();
    } else if (checkout === "canceled") {
      toast.message(t("checkoutCanceled"));
    }
    window.history.replaceState(null, "", returnUrl());
  }, [checkout, t]);

  async function handleOpenPortal() {
    setOpeningPortal(true);
    try {
      const session = await openPortal({ returnUrl: returnUrl(), locale });
      window.location.assign(session.url);
    } catch {
      toast.error(t("openPortalError"));
      setOpeningPortal(false);
    }
  }

  async function handleCancelNow() {
    setCancelingNow(true);
    try {
      await cancel({ immediate: true });
      toast.success(t("canceled"));
      refresh();
      return true;
    } catch {
      toast.error(t("cancelError"));
      return false;
    } finally {
      setCancelingNow(false);
    }
  }

  async function handleDownloadInvoice(stripeInvoiceId: string) {
    setDownloadingInvoiceId(stripeInvoiceId);
    try {
      const result = await getInvoice({ stripeInvoiceId });
      const url = result.invoicePdfUrl ?? result.hostedInvoiceUrl;
      if (!url) {
        toast.error(t("pdfUnavailable"));
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      toast.error(t("downloadError"));
    } finally {
      setDownloadingInvoiceId(null);
    }
  }

  const activeSubscription = selectSubscription(subscriptions ?? []);
  return {
    loadingSubscriptions: subscriptions === undefined,
    activeSubscription,
    activeProduct: products.items.find(
      (product) => product.stripePriceId === activeSubscription?.priceId,
    ),
    hasManagedSubscription:
      !!activeSubscription &&
      isManagedSubscriptionStatus(activeSubscription.status),
    scheduledCancellationDate:
      activeSubscription?.cancelAt ?? activeSubscription?.currentPeriodEnd,
    productsError: products.failed,
    refreshing: products.loading || invoices.loading,
    invoices,
    downloadingInvoiceId,
    openingPortal,
    cancelingNow,
    refresh,
    handleOpenPortal,
    handleCancelNow,
    handleDownloadInvoice,
  };
}
