import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import {
  deleteOptionSet,
  getOptionSet,
  saveOptionSet,
  setProductOptionSets,
} from "@/server/catalog/option-sets";
import { lineKey, type ProductOptionSet, resolveSelections } from "@/server/catalog/selections";
import { COMMERCE_TABLES, makeCake, placeOrder } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;
const choice = (label: string, pricing: "once" | "each" | "percent", amount: number, active = true) => ({
  id: label.toLowerCase(),
  label,
  pricing,
  amount,
  active,
});
const set = (over: Partial<ProductOptionSet>): ProductOptionSet => ({
  id: "flavour",
  label: "Flavour",
  help: "",
  type: "single",
  required: true,
  choices: [choice("Vanilla", "each", 0), choice("Lemon", "percent", 15), choice("Old", "each", 0, false)],
  limits: {},
  ...over,
});
const ctx = { variantId: "v1", variantPriceCents: 40_800, quantity: 2 };

describe("choices", () => {
  it("prices percent, per item and once amounts", () => {
    const topper = set({ id: "topper", label: "Topper", choices: [choice("Gold", "once", 25_000)] });
    const r = resolveSelections(
      [set({}), topper],
      { flavour: { choices: ["lemon"] }, topper: { choices: ["gold"] } },
      ctx,
    );
    expect(r).toMatchObject({ eachCents: 6_120, onceCents: 25_000, problems: {} });
    expect(r.display).toEqual([
      { label: "Flavour", value: "Lemon", amountCents: 12_240 },
      { label: "Topper", value: "Gold", amountCents: 25_000 },
    ]);
  });

  it("asks for what is missing and refuses choices that are gone or too many", () => {
    expect(resolveSelections([set({})], {}, ctx).problems.flavour).toMatch(/choose one/);
    expect(resolveSelections([set({})], { flavour: { choices: ["old"] } }, ctx).problems.flavour).toMatch(
      /no longer offered/,
    );
    const many = set({ type: "multiple", limits: { v1: 1, "*": 2 } });
    const both = { flavour: { choices: ["vanilla", "lemon"] } };
    expect(resolveSelections([many], both, ctx).problems.flavour).toMatch(/up to 1/);
    expect(resolveSelections([many], both, { ...ctx, variantId: "v2" }).problems).toEqual({});
    expect(resolveSelections([], both, ctx).clean).toEqual({});
  });

  it("treats the same choices in another order as one item", () => {
    expect(lineKey("v", { a: { choices: ["1", "2"] }, b: { text: "x" } })).toBe(
      lineKey("v", { b: { text: "x" }, a: { choices: ["2", "1"] } }),
    );
  });
});

describe("shared option sets", () => {
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
  });

  it("a flavour added once is offered on every cake, and an order keeps what was charged", async () => {
    const input = {
      name: "Cake flavours",
      label: "Flavour",
      type: "single" as const,
      choices: [{ label: "Vanilla", pricing: "each" as const, amount: 0, active: true }],
    };
    const id = await saveOptionSet(db, actor, null, input);
    const cakes = [await makeCake(db), await makeCake(db, { title: "Marble" })];
    for (const c of cakes)
      await setProductOptionSets(db, actor, c.id, [{ optionSetId: id, required: true, limits: {} }]);
    const before = (await getOptionSet(db, id))!.choices;
    await saveOptionSet(db, actor, id, {
      ...input,
      choices: [...before, { label: "Red velvet", pricing: "percent", amount: 10, active: true }],
    });
    const after = (await getOptionSet(db, id))!;
    expect(after.choices[0]!.id).toBe(before[0]!.id);
    expect(after.products.map((p) => p.title)).toEqual(["Marble", "Vanilla Celebration Cake"]);
    await expect(deleteOptionSet(db, actor, id)).rejects.toThrow(/Still used by 2/);

    const cartId = await ensureCart(db, null);
    const variantId = cakes[1]!.variants[0]!.id;
    await expect(addToCart(db, cartId, { variantId, quantity: 1 })).rejects.toThrow(/Flavour/);
    const selections = { [id]: { choices: [after.choices[1]!.id] } };
    await addToCart(db, cartId, { variantId, quantity: 2, selections });
    await addToCart(db, cartId, { variantId, quantity: 1, selections });
    const cart = (await loadCart(db, cartId))!;
    expect(cart.lines).toHaveLength(1);
    expect(cart.totals.subtotalCents).toBe(3 * 38_500);

    await updatePaymentDetails();
    const order = await placeOrder(db, cartId);
    await saveOptionSet(db, actor, id, { ...input, choices: before });
    const [line] = await db.select().from(T.orderLines).where(eq(T.orderLines.orderId, order.orderId));
    expect(line!.selections).toEqual([{ label: "Flavour", value: "Red velvet", amountCents: 10_500 }]);
  });

  it("holds the smallest order for a product", async () => {
    const favours = await makeCake(db, { title: "Cookie Favours", minQuantity: 12 }, 100);
    const cartId = await ensureCart(db, null);
    await expect(addToCart(db, cartId, { variantId: favours.variants[0]!.id, quantity: 6 })).rejects.toThrow(
      /12/,
    );
    await addToCart(db, cartId, { variantId: favours.variants[0]!.id, quantity: 12 });
  });
});

async function updatePaymentDetails() {
  const { updateSetting } = await import("@/server/settings/service");
  await updateSetting(db, actor, "store.eft_bank_details", {
    accountHolder: "Test Bakery",
    bank: "Test Bank",
    accountNumber: "62000000000",
    branchCode: "250655",
    accountType: "Cheque",
  });
}
