"use client";

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@turbotemplate/ui/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@turbotemplate/ui/components/ui/chart";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@turbotemplate/ui/components/ui/select";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@turbotemplate/ui/components/ui/toggle-group";
import { useFormatter, useTranslations } from "next-intl";
import * as React from "react";
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";
import { Copy } from "@/components/copy";
import visitors from "../app/visitors.json";

const ranges = [
  { days: visitors.length, label: "Last3Months" },
  { days: 30, label: "Last30Days" },
  { days: 7, label: "Last7Days" },
] as const;

export function ChartAreaInteractive() {
  const t = useTranslations("dashboard");
  const format = useFormatter();
  const [days, setDays] = React.useState(30);
  const filteredData = visitors.slice(-days);
  const items = ranges.map((range) => ({
    value: String(range.days),
    label: t(range.label),
  }));
  const config = {
    desktop: { label: t("desktop"), color: "var(--chart-1)" },
    mobile: { label: t("mobile"), color: "var(--chart-2)" },
  } satisfies ChartConfig;
  const total = filteredData.reduce(
    (sum, row) => sum + row.desktop + row.mobile,
    0,
  );
  const chartId = React.useId();
  return (
    <Card className="@container/card py-5">
      <CardHeader className="items-center gap-2 px-5">
        <CardTitle className="text-sm text-muted-foreground">
          <Copy id="TotalVisitors" />
        </CardTitle>
        <CardDescription
          className="text-2xl font-semibold tracking-tight text-foreground tabular-nums"
          aria-live="polite"
        >
          {format.number(total)}
        </CardDescription>
        <CardAction className="self-center">
          <ToggleGroup
            aria-label={t("selectView")}
            value={[String(days)]}
            onValueChange={([value]) => {
              if (value) setDays(Number(value));
            }}
            size="sm"
            className="hidden bg-muted p-1 @[600px]/card:flex"
          >
            {items.map(({ label, value }) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className="px-3 text-muted-foreground data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-xs"
              >
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Select
            items={items}
            value={String(days)}
            onValueChange={(value) => {
              if (value) setDays(Number(value));
            }}
          >
            <SelectTrigger
              className="max-w-36 @[600px]/card:hidden"
              size="sm"
              aria-label={t("selectView")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              {items.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="px-3 sm:px-5">
        <div className="mb-5 flex gap-4 text-xs text-muted-foreground">
          {Object.values(config).map(({ color, label }) => (
            <span className="flex items-center gap-1.5" key={color}>
              <span
                style={{ background: color }}
                className="size-2 rounded-full"
              />
              {label}
            </span>
          ))}
        </div>
        <ChartContainer
          config={config}
          className="aspect-auto h-[230px] w-full"
        >
          <AreaChart data={filteredData}>
            <defs>
              <linearGradient
                id={`${chartId}-desktop`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="5%"
                  stopColor="var(--color-desktop)"
                  stopOpacity={0.25}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-desktop)"
                  stopOpacity={0}
                />
              </linearGradient>
              <linearGradient
                id={`${chartId}-mobile`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="5%"
                  stopColor="var(--color-mobile)"
                  stopOpacity={0.15}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-mobile)"
                  stopOpacity={0}
                />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 4" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={32}
              tickFormatter={(value) => {
                const date = new Date(value);
                return format.dateTime(date, {
                  timeZone: "UTC",
                  month: "short",
                  day: "numeric",
                });
              }}
            />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => {
                    return format.dateTime(
                      new Date(
                        typeof value === "string" || typeof value === "number"
                          ? value
                          : "",
                      ),
                      {
                        timeZone: "UTC",
                        month: "short",
                        day: "numeric",
                      },
                    );
                  }}
                  indicator="dot"
                />
              }
            />
            <Area
              dataKey="mobile"
              type="monotone"
              strokeWidth={2}
              fill={`url(#${chartId}-mobile)`}
              stroke="var(--color-mobile)"
              stackId="a"
            />
            <Area
              dataKey="desktop"
              type="monotone"
              strokeWidth={2}
              fill={`url(#${chartId}-desktop)`}
              stroke="var(--color-desktop)"
              stackId="a"
            />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
