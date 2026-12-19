import { expect, it } from "vitest";
import { isManagedSubscriptionStatus, selectSubscription } from "./billing";

it.each(["active", " Trialing ", "past_due"])(
  "prefers the latest managed subscription (%s) even when a canceled plan ends later",
  (status) => {
    const plan = { status, currentPeriodEnd: 20 };
    const items = Object.freeze([
      { status: "canceled", currentPeriodEnd: 30 },
      plan,
      { status: "active", currentPeriodEnd: 10 },
    ]);
    expect(selectSubscription(items)).toBe(plan);
  },
);
it("returns the latest historical plan without making it cancelable", () => {
  const canceled = { status: "canceled", currentPeriodEnd: 30 };
  expect(
    selectSubscription([{ status: "unpaid", currentPeriodEnd: 10 }, canceled]),
  ).toBe(canceled);
  expect(isManagedSubscriptionStatus(canceled.status)).toBe(false);
  expect(selectSubscription([])).toBeNull();
});
