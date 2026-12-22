import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const BRAND_GOLD = ["#b69778", "#b69576"];
const brandGold = (n: { any: { data?: { fgColor?: string; bgColor?: string } }[] }) =>
  n.any.some((c) => BRAND_GOLD.includes(c.data?.fgColor ?? "") || BRAND_GOLD.includes(c.data?.bgColor ?? ""));

/** Serious and critical accessibility problems fail the test; minor ones are left to review. */
async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    // Her measured gold, used for headings and buttons, is below the contrast guideline. That is
    // the brand's choice; anything else that is hard to read still fails.
    .map((v) => ({ ...v, nodes: v.id === "color-contrast" ? v.nodes.filter((n) => !brandGold(n)) : v.nodes }))
    .filter((v) => v.nodes.length);
  expect(
    blocking.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`),
  ).toEqual([]);
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text());
  });
  return errors;
}

test("home, shop and policy pages load, are accessible and send security headers", async ({ page }) => {
  const errors = watchErrors(page);
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  await expect(page.locator("h1").first()).toBeVisible();
  await expectAccessible(page);

  await page.goto("/shop");
  await expect(page.locator("a[href^='/products/']").first()).toBeVisible();
  await expectAccessible(page);

  for (const slug of ["about", "weddings", "gallery", "contact", "delivery", "terms", "privacy"]) {
    const r = await page.goto(`/pages/${slug}`);
    expect(r?.status(), slug).toBe(200);
  }
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test("a shopper can put a cake in the bag and reach delivery options at checkout", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/shop");
  await page.locator("a[href^='/products/']").first().click();
  await expect(page.locator("h1").first()).toBeVisible();
  await expectAccessible(page);

  const add = page.getByRole("button", { name: /add to bag/i }).first();
  // Fill in every question on the page: a size, a flavour, colours, wording.
  const form = page.locator("form").filter({ has: add });
  for (const select of await form.locator("select").all()) await select.selectOption({ index: 1 });
  for (const group of await form.locator("fieldset").all()) {
    const choice = group.locator("input[type=radio]:enabled, input[type=checkbox]:enabled").first();
    if (await choice.count()) await choice.check({ force: true });
  }
  for (const text of await form.locator("input[type=text], textarea").all()) await text.fill("Blush pink");
  await add.click();
  await expect(page.getByText(/added to your bag/i).first()).toBeVisible();

  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your bag" })).toBeVisible();
  await expectAccessible(page);

  await page.goto("/checkout");
  await expect(page.getByLabel(/email/i).first()).toBeVisible();
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test("unknown links fail safely", async ({ page, request }) => {
  expect((await page.goto("/products/this-does-not-exist"))?.status()).toBe(404);
  // A forged recovery link opens nobody's bag.
  await page.goto("/cart/recover/00000000-0000-4000-8000-000000000000?t=forged");
  await expect(page.getByRole("heading", { name: /your bag is empty/i })).toBeVisible();
  // Webhooks refuse unsigned deliveries.
  const hook = await request.post("/api/webhooks/yoco", { data: { type: "payment.succeeded" } });
  expect(hook.status()).toBe(401);
  // The admin is not reachable signed out.
  await page.goto("/admin/orders");
  await expect(page).toHaveURL(/\/admin\/login/);
});
