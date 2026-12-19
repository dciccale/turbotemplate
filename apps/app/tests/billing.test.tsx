import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import en from "@turbotemplate/i18n/messages/en.json";
import { type FunctionReference, getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import { DashboardBillingSection } from "../components/dashboard-billing-section";

const actions = vi.hoisted(() => ({
  "stripe:listAvailableProducts": vi.fn(),
  "stripe:listInvoicesForCurrentUser": vi.fn(),
  "stripe:createCustomerPortalSessionForCurrentUser": vi.fn(),
  "stripe:cancelSubscriptionForCurrentUser": vi.fn(),
  "stripe:getInvoiceDownloadLink": vi.fn(),
}));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  message: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(location.search),
}));
vi.mock("convex/react", () => ({
  useQuery: () => [plan],
  useAction: (ref: FunctionReference<"action">) => {
    const name = getFunctionName(ref);
    return Object.entries(actions).find(([key]) => key === name)?.[1];
  },
}));

const plan = {
  status: "active",
  priceId: "price_1",
  currentPeriodEnd: 1800000000,
  cancelAtPeriodEnd: false,
};
const invoice = {
  stripeInvoiceId: "in_1",
  number: "INV-001",
  amountPaid: 1200,
  currency: "usd",
  status: "paid",
  created: 1790000000,
};
const products = actions["stripe:listAvailableProducts"];
const invoices = actions["stripe:listInvoicesForCurrentUser"];
const cancel = actions["stripe:cancelSubscriptionForCurrentUser"];

function show() {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DashboardBillingSection />
    </NextIntlClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  history.replaceState(null, "", "/app/billing");
  plan.status = "active";
  products.mockResolvedValue([
    {
      stripePriceId: plan.priceId,
      name: "Pro",
      unitAmount: 1200,
      currency: "usd",
      mode: "subscription",
      interval: "month",
    },
  ]);
  invoices.mockResolvedValue([invoice]);
});

it("keeps plan controls usable when invoices fail and retries on refresh", async () => {
  invoices.mockRejectedValueOnce(new Error("internal failure"));
  show();
  await screen.findByText(en.billing.loadInvoices);
  expect(screen.getByText(/\$12.00 \/ month/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText(invoice.number);
  expect(screen.queryByText(en.billing.loadInvoices)).toBeNull();
});

it("handles checkout once and ignores an older response after refresh", async () => {
  history.replaceState(
    null,
    "",
    "/app/billing?from=plan&checkout=success#invoices",
  );
  let finishRequest: () => void;
  invoices.mockReturnValueOnce(
    new Promise<never[]>((resolve) => {
      finishRequest = () => resolve([]);
    }),
  );
  show();
  await screen.findByText(invoice.number);
  await act(async () => finishRequest());
  expect(screen.getByText(invoice.number)).toBeTruthy();
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(
    en.billing.checkoutComplete,
  );
  expect(location.search + location.hash).toBe("?from=plan#invoices");
});

it("uses the hosted invoice when no PDF exists and reports missing links", async () => {
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  const download = actions["stripe:getInvoiceDownloadLink"];
  download
    .mockResolvedValueOnce({ hostedInvoiceUrl: "https://example.test/receipt" })
    .mockResolvedValueOnce({});
  show();
  const button = await screen.findByRole("button", { name: "PDF" });
  fireEvent.click(button);
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith(
      "https://example.test/receipt",
      "_blank",
      "noopener,noreferrer",
    ),
  );
  expect(download).toHaveBeenCalledWith({
    stripeInvoiceId: invoice.stripeInvoiceId,
  });
  fireEvent.click(button);
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(en.billing.pdfUnavailable),
  );
  expect(open).toHaveBeenCalledTimes(1);
});

it("keeps cancellation behind confirmation and lets the user retry a failure", async () => {
  cancel
    .mockRejectedValueOnce(new Error("private"))
    .mockResolvedValueOnce(null);
  show();
  await screen.findByText(invoice.number);
  fireEvent.click(screen.getByRole("button", { name: "Cancel now" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(cancel).not.toHaveBeenCalled();
  const confirm = within(dialog).getByRole("button", { name: "Cancel now" });
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(en.billing.cancelError),
  );
  fireEvent.click(confirm);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(cancel).toHaveBeenCalledWith({ immediate: true });
  expect(invoices).toHaveBeenCalledTimes(2);
  expect(toast.success).toHaveBeenCalledWith(en.billing.canceled);
});

it("never offers cancellation or renewal for a historical subscription", async () => {
  plan.status = "canceled";
  show();
  await screen.findByText(invoice.number);
  expect(screen.queryByRole("button", { name: "Cancel now" })).toBeNull();
  expect(screen.queryByText(/Renews on/)).toBeNull();
});

it("retains portal access without a catalog and only shows the localized failure", async () => {
  products.mockRejectedValue(new Error("internal"));
  const portal = actions["stripe:createCustomerPortalSessionForCurrentUser"];
  portal.mockRejectedValue(new Error("sensitive details"));
  show();
  await screen.findByText(/Could not load plan catalog/);
  fireEvent.click(screen.getByRole("button", { name: "Open billing portal" }));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      en.billing.openPortalError,
    ),
  );
  expect(portal).toHaveBeenCalledWith({
    locale: "en",
    returnUrl: location.href,
  });
});
