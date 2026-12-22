import { describe, expect, it } from "vitest";
import {
  type CouponRule,
  computeTotals,
  evaluateCoupon,
  freeShipping,
  priceLines,
} from "@/server/cart/pricing";

const line = (id: string, productId: string, quantity: number, price: number, each = 0, once = 0) => ({
  id,
  productId,
  quantity,
  variantPriceCents: price,
  eachCents: each,
  onceCents: once,
});

const coupon = (over: Partial<CouponRule> = {}): CouponRule => ({
  code: "X",
  type: "percent",
  value: 10,
  minSubtotalCents: 0,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  usageLimitPerCustomer: null,
  timesUsed: 0,
  active: true,
  eligibleProductIds: null,
  ...over,
});

describe("priceLines", () => {
  it("applies price breaks across sizes of the same product", () => {
    const priced = priceLines(
      [line("a", "cake", 6, 35_000), line("b", "cake", 5, 37_000)],
      new Map([["cake", [{ minQty: 10, unitPriceCents: 30_000 }]]]),
    );
    expect(priced.map((p) => p.unitPriceCents)).toEqual([30_000, 30_000]);
    expect(priced[1]!.lineTotalCents).toBe(150_000);
  });

  it("never raises a price with a break", () => {
    const [p] = priceLines(
      [line("a", "cake", 12, 25_000)],
      new Map([["cake", [{ minQty: 10, unitPriceCents: 30_000 }]]]),
    );
    expect(p!.unitPriceCents).toBe(25_000);
  });

  it("adds extras per unit or once for the line, on top of a quantity break", () => {
    const [p] = priceLines(
      [line("a", "cupcakes", 24, 3_400, 510, 25_000)],
      new Map([["cupcakes", [{ minQty: 24, unitPriceCents: 3_000 }]]]),
    );
    expect(p).toMatchObject({
      unitPriceCents: 3_510,
      onceCents: 25_000,
      lineTotalCents: 24 * 3_510 + 25_000,
    });
    expect(p!.listUnitPriceCents).toBe(3_910);
  });
});

describe("evaluateCoupon", () => {
  const lines = [{ ...priceLines([line("a", "cake", 2, 30_000)], new Map())[0]!, productId: "cake" }];
  const now = new Date("2026-12-03T10:00:00Z");

  it("percent off the eligible subtotal", () => {
    expect(evaluateCoupon(coupon(), { lines, now, usesByThisCustomer: 0 })).toMatchObject({
      ok: true,
      discountCents: 6_000,
    });
  });

  it("caps a fixed discount at the eligible subtotal", () => {
    expect(
      evaluateCoupon(coupon({ type: "fixed", value: 1_000_000 }), { lines, now, usesByThisCustomer: 0 })
        .discountCents,
    ).toBe(60_000);
  });

  it("rejects expired, used up, per-customer and minimum spend", () => {
    expect(
      evaluateCoupon(coupon({ endsAt: new Date("2026-12-01") }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
    expect(
      evaluateCoupon(coupon({ usageLimit: 5, timesUsed: 5 }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
    expect(
      evaluateCoupon(coupon({ usageLimitPerCustomer: 1 }), { lines, now, usesByThisCustomer: 1 }).ok,
    ).toBe(false);
    expect(
      evaluateCoupon(coupon({ minSubtotalCents: 100_000 }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
  });

  it("only discounts eligible products", () => {
    expect(
      evaluateCoupon(coupon({ eligibleProductIds: ["other"] }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
  });

  it("free shipping coupons discount nothing but flag delivery", () => {
    expect(
      evaluateCoupon(coupon({ type: "free_shipping" }), { lines, now, usesByThisCustomer: 0 }),
    ).toMatchObject({ ok: true, discountCents: 0, freeShipping: true });
  });
});

describe("totals", () => {
  it("VAT is included in the total, not added", () => {
    const t = computeTotals({
      subtotalCents: 100_000,
      discountCents: 0,
      shippingCents: 15_000,
      vat: { enabled: true, ratePercent: 15 },
    });
    expect(t.totalCents).toBe(115_000);
    expect(t.taxCents).toBe(15_000);
  });

  it("no VAT line when not registered", () => {
    expect(
      computeTotals({
        subtotalCents: 100_000,
        discountCents: 0,
        shippingCents: 0,
        vat: { enabled: false, ratePercent: 15 },
      }).taxCents,
    ).toBe(0);
  });

  it("free delivery threshold", () => {
    const rule = { enabled: true, thresholdCents: 100_000 };
    expect(freeShipping(rule, 120_000).qualifies).toBe(true);
    expect(freeShipping(rule, 80_000).remainingCents).toBe(20_000);
  });
});
