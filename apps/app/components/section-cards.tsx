"use client";
import { Card } from "@turbotemplate/ui/components/ui/card";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CircleDollarSign,
  UserPlus,
  Users,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

export function SectionCards() {
  const format = useFormatter();
  const t = useTranslations("dashboard");
  const metrics = [
    [
      "TotalRevenue",
      CircleDollarSign,
      format.number(1250, { style: "currency", currency: "USD" }),
      0.125,
    ],
    ["NewCustomers", UserPlus, format.number(1234), -0.2],
    ["ActiveAccounts", Users, format.number(45678), 0.125],
    [
      "GrowthRate",
      Activity,
      format.number(0.045, { style: "percent", maximumFractionDigits: 1 }),
      0.045,
    ],
  ] as const;
  return (
    <dl className="grid gap-4 px-4 @sm/main:grid-cols-2 @5xl/main:grid-cols-4 lg:px-6">
      {metrics.map(([key, Icon, value, change]) => {
        const Trend = change >= 0 ? ArrowUpRight : ArrowDownRight;
        return (
          <Card key={key} className="@container/metric gap-4 p-4 sm:p-5">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4 shrink-0" />
              {t(key)}
            </dt>
            <dd className="mt-auto flex flex-col items-start justify-between gap-2 font-semibold tabular-nums @[13rem]/metric:flex-row @[13rem]/metric:items-center">
              <span className="text-2xl @[13rem]/metric:text-[1.7rem] tracking-[-0.045em]">
                {value}
              </span>
              <span
                className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium ${change >= 0 ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}
              >
                <Trend className="size-3.5" />
                {format.number(change, {
                  style: "percent",
                  maximumFractionDigits: 1,
                  signDisplay: "always",
                })}
              </span>
            </dd>
          </Card>
        );
      })}
    </dl>
  );
}
