import { expect, test } from "@playwright/test";

test("the production home page preserves language and framework cache keys", async ({
  request,
}) => {
  const response = await request.get("/", {
    headers: { "Accept-Language": "en" },
  });
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const fields = response.headers().vary?.toLowerCase().split(/,\s*/) ?? [];
  expect(fields).toEqual(
    expect.arrayContaining(["cookie", "accept-language", "rsc"]),
  );
  expect(new Set(fields).size).toBe(fields.length);
});

test("language selection keeps the page, query and fragment", async ({
  page,
}) => {
  await page.goto("/pricing?from=test#plans");
  const language = page.getByRole("button", { name: "Language" });
  await language.press("Enter");
  await page.getByRole("menuitem", { name: "Español" }).press("Enter");
  await expect(page).toHaveURL("/es/pricing?from=test#plans");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.goto("/");
  await expect(page).toHaveURL("/es");
});

test("mobile navigation restores focus, opens FAQ and keeps the selected theme", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Toggle theme" }).click();
  const root = page.locator("html");
  await expect(root).toHaveClass(/dark/);
  const menu = page.getByRole("button", { name: "Open menu" });
  await menu.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.click();
  await sheet.getByRole("link", { name: "FAQ" }).click();
  await expect(page).toHaveURL("/faq");
  await expect(sheet).toBeHidden();
  await page.reload();
  await expect(root).toHaveClass(/dark/);
  const question = page.getByRole("button", {
    name: "Can I change the design and stack?",
  });
  await question.click();
  await expect(question).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByText(/The components and configuration/),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

test("quickstart copies runnable commands without the comments", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split("\n")).toEqual([
    expect.stringMatching(
      /^git clone https:\/\/github.com\/.+\.git my-project$/,
    ),
    "cd my-project",
    "bun install",
  ]);
});
