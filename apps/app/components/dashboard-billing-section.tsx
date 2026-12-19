"use client";

import {
  formatMoney as localizedMoney,
  parseLocale,
} from "@turbotemplate/i18n";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@turbotemplate/ui/components/ui/alert-dialog";
import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@turbotemplate/ui/components/ui/card";
import { Skeleton } from "@turbotemplate/ui/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@turbotemplate/ui/components/ui/table";
import {
  CreditCard,
  Download,
  ExternalLink,
  Loader2,
  Receipt,
  RefreshCcw,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Copy } from "@/components/copy";
import { useBilling } from "@/hooks/use-billing";
import { billingIntervalKey, billingStatusKey } from "@/i18n/labels";

type Billing = ReturnType<typeof useBilling>;
type BillingProduct = NonNullable<Billing["activeProduct"]>;

function badgeClassNameForStatus(status: string) {
  const normalized = status.trim().toLowerCase();
  if (normalized === "paid" || normalized === "active") {
    return "border-success/25 bg-success/10 text-success";
  }
  if (normalized === "trialing") {
    return "border-info/25 bg-info/10 text-info";
  }
  if (normalized === "past_due") {
    return "border-warning/25 bg-warning/10 text-warning";
  }
  if (normalized === "open" || normalized === "draft") {
    return "border-border bg-muted text-muted-foreground";
  }
  return "border-destructive/20 bg-destructive/10 text-destructive";
}

function useBillingFormat() {
  const t = useTranslations("billing");
  const locale = parseLocale(useLocale()) ?? "en";
  const format = useFormatter();
  const formatMoney = (amount: number, currency: string) =>
    localizedMoney(amount, currency, locale);
  const formatInvoiceDate = (seconds: number) =>
    format.dateTime(new Date(seconds * 1000), {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  const statusLabel = (status: string) =>
    t(billingStatusKey(status.trim().toLowerCase()));
  const formatProductPrice = (product: BillingProduct) => {
    const amount = formatMoney(product.unitAmount, product.currency);
    const count = product.intervalCount ?? 1;
    const interval = billingIntervalKey(product.interval);
    return product.mode === "payment"
      ? amount
      : t("recurringPrice", {
          amount,
          count,
          interval: t(interval, { count }),
        });
  };
  return { formatMoney, formatInvoiceDate, statusLabel, formatProductPrice };
}

export function DashboardBillingSection() {
  const billing = useBilling();
  return (
    <section id="billing" className="space-y-4 px-4 lg:px-6">
      <PlanOverview billing={billing} />
      <InvoiceHistory
        invoices={billing.invoices}
        downloadingInvoiceId={billing.downloadingInvoiceId}
        handleDownloadInvoice={billing.handleDownloadInvoice}
      />
    </section>
  );
}

function PlanOverview({ billing }: { billing: Billing }) {
  const {
    activeSubscription,
    activeProduct,
    hasManagedSubscription,
    scheduledCancellationDate,
    loadingSubscriptions,
    invoices,
    refreshing,
    productsError,
    refresh,
    openingPortal,
    cancelingNow,
    handleOpenPortal,
    handleCancelNow,
  } = billing;
  const { formatMoney, formatInvoiceDate, statusLabel, formatProductPrice } =
    useBillingFormat();
  const t = useTranslations("billing");
  const [cancelNowOpen, setCancelNowOpen] = useState(false);
  const lastInvoice = invoices.items[0];
  const periodLabel =
    activeSubscription?.cancelAtPeriodEnd && scheduledCancellationDate
      ? t("endDate", { date: formatInvoiceDate(scheduledCancellationDate) })
      : activeSubscription && hasManagedSubscription
        ? t("renewDate", {
            date: formatInvoiceDate(activeSubscription.currentPeriodEnd),
          })
        : t("portalHelp");

  return (
    <>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CreditCard className="size-4" />
              <Copy id="BillingDashboard" />
            </CardTitle>
            <CardDescription>
              <Copy id="ViewYourCurrentPlanManageItInTheStripePortalAndDownloadInvoicePdfs" />
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border bg-muted/20 p-4">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                <Copy id="CurrentPlan" />
              </div>
              <div className="mt-2 text-lg font-semibold">
                {activeProduct?.name ??
                  (activeSubscription
                    ? activeSubscription.priceId
                    : t("noSubscription"))}
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {activeProduct
                  ? formatProductPrice(activeProduct)
                  : activeSubscription
                    ? t("priceId", { id: activeSubscription.priceId })
                    : t("noLinkedSubscription")}
              </div>
            </div>
            <div className="rounded-xl border bg-muted/20 p-4">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                <Copy id="SubscriptionStatus" />
              </div>
              <div className="mt-2 text-lg font-semibold">
                {activeSubscription
                  ? statusLabel(activeSubscription.status)
                  : t("inactive")}
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {periodLabel}
              </div>
            </div>
            <div className="rounded-xl border bg-muted/20 p-4">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                <Copy id="LatestInvoice" />
              </div>
              <div className="mt-2 text-lg font-semibold">
                {lastInvoice
                  ? formatMoney(
                      lastInvoice.amountPaid || lastInvoice.amountDue,
                      lastInvoice.currency,
                    )
                  : t("noInvoices")}
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {lastInvoice
                  ? `${formatInvoiceDate(lastInvoice.created)} · ${statusLabel(lastInvoice.status)}`
                  : t("invoiceHelp")}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <Copy id="Subscription" />
            </CardTitle>
            <CardDescription>
              <Copy id="ManageYourSubscriptionFromStripeWithCurrentCancellationStateMirroredHere" />
            </CardDescription>
            <CardAction>
              <Button
                variant="outline"
                size="sm"
                onClick={refresh}
                disabled={refreshing}
              >
                <RefreshCcw />
                <Copy id="Refresh" />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            {loadingSubscriptions ? (
              <Skeleton className="h-24 rounded-xl" />
            ) : activeSubscription ? (
              <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">
                      {activeProduct?.name ?? activeSubscription.priceId}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {periodLabel}
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={badgeClassNameForStatus(
                      activeSubscription.status,
                    )}
                  >
                    {statusLabel(activeSubscription.status)}
                  </Badge>
                </div>
                {activeSubscription.cancelAtPeriodEnd ? (
                  <p className="rounded-lg border border-warning/20 bg-warning/10 px-3 py-2 text-sm text-warning">
                    {t("cancelScheduled", {
                      date: scheduledCancellationDate
                        ? formatInvoiceDate(scheduledCancellationDate)
                        : t("nextBillingDate"),
                    })}
                  </p>
                ) : null}
                {productsError ? (
                  <p className="text-sm text-muted-foreground">
                    <Copy id="CouldNotLoadPlanCatalogMetadataStripePortalAccessStillWorks" />
                  </p>
                ) : null}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    className="flex-1"
                    variant="outline"
                    onClick={handleOpenPortal}
                    disabled={openingPortal}
                  >
                    {openingPortal ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <ExternalLink />
                    )}
                    <Copy id="OpenBillingPortal" />
                  </Button>
                  {hasManagedSubscription ? (
                    <Button
                      className="flex-1"
                      variant="destructive"
                      onClick={() => setCancelNowOpen(true)}
                      disabled={cancelingNow}
                    >
                      {cancelingNow ? (
                        <Loader2 className="animate-spin" />
                      ) : null}
                      <Copy id="CancelNow" />
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                <Copy id="NoActiveSubscriptionFoundForThisAccount" />
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={cancelNowOpen} onOpenChange={setCancelNowOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Copy id="CancelSubscriptionImmediately" />
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Copy id="ThisEndsAccessNowInsteadOfWaitingForTheBillingPeriodToFinishStripeWillMarkTheSubscriptionA" />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelingNow}>
              <Copy id="KeepIt" />
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                if (await handleCancelNow()) setCancelNowOpen(false);
              }}
              disabled={cancelingNow}
            >
              {cancelingNow ? <Loader2 className="animate-spin" /> : null}
              <Copy id="CancelNow" />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function InvoiceHistory({
  invoices,
  downloadingInvoiceId,
  handleDownloadInvoice,
}: Pick<
  Billing,
  "invoices" | "downloadingInvoiceId" | "handleDownloadInvoice"
>) {
  const t = useTranslations("billing");
  const { formatMoney, formatInvoiceDate, statusLabel } = useBillingFormat();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Receipt className="size-4" />
          <Copy id="Invoices" />
        </CardTitle>
        <CardDescription>
          <Copy id="DownloadStripeHostedInvoicePdfsForCompletedBillingEvents" />
        </CardDescription>
      </CardHeader>
      <CardContent>
        {invoices.loading ? (
          <div className="space-y-3">
            {[
              "invoice-skeleton-1",
              "invoice-skeleton-2",
              "invoice-skeleton-3",
              "invoice-skeleton-4",
            ].map((key) => (
              <Skeleton key={key} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : invoices.failed ? (
          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
            {t("loadInvoices")}
          </div>
        ) : invoices.items.length === 0 ? (
          <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
            <Copy id="NoInvoicesFoundForThisUserYet" />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <Copy id="Invoice" />
                </TableHead>
                <TableHead>
                  <Copy id="Date" />
                </TableHead>
                <TableHead>
                  <Copy id="Status" />
                </TableHead>
                <TableHead>
                  <Copy id="Amount" />
                </TableHead>
                <TableHead className="text-right">
                  <Copy id="Download" />
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.items.map((invoice) => (
                <TableRow key={invoice.stripeInvoiceId}>
                  <TableCell>
                    <div className="font-medium">
                      {invoice.number ?? invoice.stripeInvoiceId}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {invoice.stripeInvoiceId}
                    </div>
                  </TableCell>
                  <TableCell>{formatInvoiceDate(invoice.created)}</TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className={badgeClassNameForStatus(invoice.status)}
                    >
                      {statusLabel(invoice.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {formatMoney(
                      invoice.amountPaid || invoice.amountDue,
                      invoice.currency,
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        handleDownloadInvoice(invoice.stripeInvoiceId)
                      }
                      disabled={downloadingInvoiceId !== null}
                    >
                      {downloadingInvoiceId === invoice.stripeInvoiceId ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Download />
                      )}
                      <Copy id="Pdf" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
