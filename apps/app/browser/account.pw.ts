import {
  clerk,
  clerkSetup,
  setupClerkTestingToken,
} from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";
import en from "@turbotemplate/i18n/messages/en.json";
import es from "@turbotemplate/i18n/messages/es.json";

test("a protected page requires sign-in and the account can open settings and billing", async ({
  page,
}) => {
  const emailAddress = process.env.E2E_CLERK_USER_EMAIL;
  if (
    !emailAddress ||
    !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_")
  ) {
    throw new Error(
      "Set E2E_CLERK_USER_EMAIL and Clerk development keys before running test:auth.",
    );
  }
  await clerkSetup({ dotenv: false });
  await setupClerkTestingToken({ page });
  await page.goto("/app/billing");
  await expect(page).toHaveURL(/\/app\/sign-in(?:[/?#]|$)/);
  await clerk.signIn({ page, emailAddress });
  try {
    await page.goto("/app");
    const nav = page.getByRole("navigation");
    await expect(nav).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();
    await nav.locator('a[href="/app/settings"]').click();
    await expect(page.locator("#preferences-title")).toBeVisible();
    await nav.locator('a[href="/app/billing"]').click();
    const billing = page.locator("#billing");
    await expect(billing).toBeVisible();
    await expect(billing.locator('[data-slot="skeleton"]')).toHaveCount(0);
    const empty = billing
      .getByText(en.dashboard.NoInvoicesFoundForThisUserYet)
      .or(billing.getByText(es.dashboard.NoInvoicesFoundForThisUserYet));
    await expect(billing.getByRole("table").or(empty)).toBeVisible();
    await page.reload();
    await expect(page.locator("#billing")).toBeVisible();
  } finally {
    await clerk.signOut({
      page,
      signOutOptions: { redirectUrl: "/app/sign-in" },
    });
  }
  await expect(page).toHaveURL(/\/app\/sign-in(?:[/?#]|$)/);
});
