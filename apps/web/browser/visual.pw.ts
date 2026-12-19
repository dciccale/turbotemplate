import { expect, test } from "@playwright/test";

const layouts = [
  {
    name: "desktop",
    width: 1440,
    height: 950,
    colorScheme: "light",
    path: "/",
  },
  { name: "mobile", width: 390, height: 900, colorScheme: "dark", path: "/es" },
] as const;

for (const { name, width, height, colorScheme, path } of layouts) {
  test(`${name} homepage hero and technology logos`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    await page.evaluate(() => document.fonts.ready);
    const hero = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { level: 1 }) });
    const logos = page.getByRole("region").filter({ hasText: "Convex" });
    await expect(hero).toHaveScreenshot(`${name}-hero.png`);
    await expect(logos).toHaveScreenshot(`${name}-logos.png`);
  });
}

for (const [width, rows] of [
  [320, 2],
  [768, 1],
] as const) {
  test(`all seven logos fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const logos = page
      .getByRole("region")
      .filter({ hasText: "Convex" })
      .locator("span");
    await expect(logos).toHaveCount(7);
    await page.evaluate(() => document.fonts.ready);
    const centers = await logos.evaluateAll((items) =>
      items.map((item) => {
        const rect = item.getBoundingClientRect();
        return Math.round(rect.top + rect.height / 2);
      }),
    );
    expect(new Set(centers).size).toBe(rows);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}
