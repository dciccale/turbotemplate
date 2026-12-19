// The plan displayed in the dashboard must match the one managed by Stripe actions.
export function isManagedSubscriptionStatus(status: string) {
  return ["active", "trialing", "past_due"].includes(
    status.trim().toLowerCase(),
  );
}

export function selectSubscription<
  T extends { status: string; currentPeriodEnd: number },
>(subscriptions: readonly T[]): T | null {
  let latest: T | null = null;
  let managed: T | null = null;
  for (const item of subscriptions) {
    if (!latest || item.currentPeriodEnd > latest.currentPeriodEnd)
      latest = item;
    if (
      isManagedSubscriptionStatus(item.status) &&
      (!managed || item.currentPeriodEnd > managed.currentPeriodEnd)
    ) {
      managed = item;
    }
  }
  return managed ?? latest;
}
