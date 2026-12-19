import { fireEvent, render, screen } from "@testing-library/react";
import en from "@turbotemplate/i18n/messages/en.json";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import visitors from "../app/visitors.json";
import { ChartAreaInteractive } from "../components/chart-area-interactive";

it("includes exactly seven daily samples and keeps the selected range on repeated clicks", () => {
  // jsdom has no layout. Give the responsive chart a measured width and height.
  using _width = vi
    .spyOn(Element.prototype, "clientWidth", "get")
    .mockReturnValue(800);
  using _height = vi
    .spyOn(Element.prototype, "clientHeight", "get")
    .mockReturnValue(230);
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ChartAreaInteractive />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole("application")).toBeTruthy();
  const total = visitors
    .slice(-7)
    .reduce((sum, day) => sum + day.desktop + day.mobile, 0)
    .toLocaleString("en-US");
  const week = screen.getByRole("button", { name: "Last 7 days" });
  fireEvent.click(week);
  expect(screen.getByText(total)).toBeTruthy();
  fireEvent.click(week);
  expect(week.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText(total)).toBeTruthy();
});
