import "server-only";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import type { CartSelections, OrderSelection } from "@/db/schema/commerce";
import { availableQuantity, stockMessage } from "@/server/catalog/pricing";
import { optionSetsFor } from "@/server/catalog/option-sets";
import { lineKey, MAX_FILES, resolveSelections } from "@/server/catalog/selections";
import { UserError } from "@/server/errors";
import { getSetting } from "@/server/settings/service";
import type { MediaRef } from "@/ui/media";
import {
  type CouponRule,
  computeTotals,
  evaluateCoupon,
  freeShipping,
  priceLines,
  type Totals,
} from "./pricing";

const T = schema;

export class CartError extends UserError {}

const selectionSchema = z.object({
  choices: z.array(z.string().max(60)).max(60).optional(),
  text: z.string().max(2_000).optional(),
  files: z.array(z.uuid()).max(MAX_FILES).optional(),
});

export const addToCartSchema = z.object({
  variantId: z.uuid(),
  quantity: z.number().int().min(1).max(10_000),
  selections: z.record(z.uuid(), selectionSchema).default({}),
});
export type AddToCartInput = z.input<typeof addToCartSchema>;

export { lineKey };

async function createCart(db: DbOrTx, customerId: string | null): Promise<string> {
  const [c] = await db.insert(T.carts).values({ customerId }).returning({ id: T.carts.id });
  return c!.id;
}

/** An active cart with this id, or a new one. Converted carts are never reused. */
export async function ensureCart(
  db: DbOrTx,
  cartId: string | null,
  customerId: string | null = null,
): Promise<string> {
  if (cartId) {
    const [c] = await db
      .select({ id: T.carts.id })
      .from(T.carts)
      .where(and(eq(T.carts.id, cartId), eq(T.carts.status, "active")));
    if (c) return c.id;
  }
  return createCart(db, customerId);
}

/** Units of a variant already in the cart. */
async function unitsInCart(db: DbOrTx, cartId: string, variantId: string, excludeLineId?: string) {
  const [r] = await db
    .select({ n: sql<number>`coalesce(sum(${T.cartLines.quantity}), 0)::int` })
    .from(T.cartLines)
    .where(
      and(
        eq(T.cartLines.cartId, cartId),
        eq(T.cartLines.variantId, variantId),
        excludeLineId ? ne(T.cartLines.id, excludeLineId) : undefined,
      ),
    );
  return r?.n ?? 0;
}

const belowMinimum = (title: string, min: number) => `${title} is made in a minimum of ${min}.`;

async function sellableVariant(db: DbOrTx, variantId: string) {
  const [row] = await db
    .select({ v: T.variants, p: T.products })
    .from(T.variants)
    .innerJoin(T.products, eq(T.products.id, T.variants.productId))
    .where(and(eq(T.variants.id, variantId), eq(T.variants.active, true), eq(T.products.status, "active")));
  if (!row) throw new CartError("This item is no longer available.");
  return row;
}

function assertStock(
  v: {
    stockMode: "tracked" | "made_to_order" | "untracked";
    onHand: number;
    reserved: number;
    title: string;
  },
  wanted: number,
  label: string,
) {
  const available = availableQuantity(v);
  if (wanted > available) {
    throw new CartError(
      available <= 0 ? `${label} is sold out.` : `Only ${available} of ${label} available.`,
    );
  }
}

export async function addToCart(db: DbOrTx, cartId: string, raw: AddToCartInput): Promise<void> {
  const parsed = addToCartSchema.safeParse(raw);
  if (!parsed.success) throw new CartError("Please choose your options again.");
  const input = parsed.data;
  const { v, p } = await sellableVariant(db, input.variantId);
  const [limits, sets, lines] = await Promise.all([
    getSetting(db, "orders.limits"),
    optionSetsFor(db, [p.id]),
    db
      .select()
      .from(T.cartLines)
      .where(and(eq(T.cartLines.cartId, cartId), eq(T.cartLines.variantId, v.id))),
  ]);
  const chosen = resolveSelections(sets.get(p.id) ?? [], input.selections, {
    variantId: v.id,
    variantPriceCents: v.priceCents,
    quantity: input.quantity,
  });
  const problems = Object.values(chosen.problems);
  if (problems.length) throw new UserError(problems[0]!, chosen.problems);
  await assertUploadsExist(db, chosen.clean);

  const key = lineKey(v.id, chosen.clean);
  const existing = lines.find((l) => lineKey(l.variantId, l.selections) === key);
  const newQty = (existing?.quantity ?? 0) + input.quantity;
  if (newQty < p.minQuantity) throw new CartError(belowMinimum(p.title, p.minQuantity));
  if (newQty > limits.maxQuantityPerLine)
    throw new CartError(
      `You can order up to ${limits.maxQuantityPerLine} of one item. For more, send us an enquiry.`,
    );
  const label = v.title === "Default" ? p.title : `${p.title} (${v.title})`;
  assertStock(v, (await unitsInCart(db, cartId, v.id)) + input.quantity, label);

  if (existing)
    await db.update(T.cartLines).set({ quantity: newQty }).where(eq(T.cartLines.id, existing.id));
  else
    await db
      .insert(T.cartLines)
      .values({ cartId, variantId: v.id, quantity: input.quantity, selections: chosen.clean });
  await touch(db, cartId);
}

async function assertUploadsExist(db: DbOrTx, selections: CartSelections) {
  const ids = Object.values(selections).flatMap((s) => s.files ?? []);
  if (!ids.length) return;
  const found = await db.select({ id: T.uploads.id }).from(T.uploads).where(inArray(T.uploads.id, ids));
  if (found.length < new Set(ids).size) throw new CartError("A photo did not upload. Please add it again.");
}

async function touch(db: DbOrTx, cartId: string) {
  await db
    .update(T.carts)
    .set({ lastActivityAt: new Date(), recoveryStage: 0 })
    .where(eq(T.carts.id, cartId));
}

export async function updateLineQuantity(
  db: DbOrTx,
  cartId: string,
  lineId: string,
  quantity: number,
): Promise<void> {
  const mine = and(eq(T.cartLines.id, lineId), eq(T.cartLines.cartId, cartId));
  const [line] = await db.select().from(T.cartLines).where(mine);
  if (!line) return;
  if (!Number.isInteger(quantity) || quantity <= 0) {
    await db.delete(T.cartLines).where(mine);
    await touch(db, cartId);
    return;
  }
  const limits = await getSetting(db, "orders.limits");
  if (quantity > limits.maxQuantityPerLine)
    throw new CartError(`You can order up to ${limits.maxQuantityPerLine} of one item.`);
  const { v, p } = await sellableVariant(db, line.variantId);
  if (quantity < p.minQuantity) throw new CartError(belowMinimum(p.title, p.minQuantity));
  if (quantity > line.quantity)
    assertStock(v, (await unitsInCart(db, cartId, v.id, lineId)) + quantity, p.title);
  await db.update(T.cartLines).set({ quantity }).where(mine);
  await touch(db, cartId);
}

/** Turn a coupon row into rules, expanding its collections to products. */
export async function couponRule(db: DbOrTx, c: typeof T.coupons.$inferSelect): Promise<CouponRule> {
  let eligible: string[] | null = null;
  if (c.productIds.length || c.collectionIds.length) {
    eligible = [...c.productIds];
    if (c.collectionIds.length) {
      const manual = await db
        .select({ productId: T.collectionProducts.productId })
        .from(T.collectionProducts)
        .where(inArray(T.collectionProducts.collectionId, c.collectionIds));
      eligible.push(...manual.map((m) => m.productId));
      const rules = await db
        .select()
        .from(T.collections)
        .where(and(inArray(T.collections.id, c.collectionIds), eq(T.collections.kind, "rule")));
      for (const r of rules) {
        if (!r.rule.tags?.length) continue;
        const ps = await db
          .select({ id: T.products.id })
          .from(T.products)
          .where(sql`${T.products.tags} && ${sql.param(r.rule.tags)}::text[]`);
        eligible.push(...ps.map((x) => x.id));
      }
    }
  }
  return { ...c, eligibleProductIds: eligible };
}

export async function findCoupon(db: DbOrTx, code: string) {
  const [c] = await db.select().from(T.coupons).where(eq(T.coupons.code, code.trim().toUpperCase()));
  return c ?? null;
}

export async function couponUses(db: DbOrTx, couponId: string, email: string): Promise<number> {
  if (!email) return 0;
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(T.couponRedemptions)
    .where(
      and(eq(T.couponRedemptions.couponId, couponId), eq(T.couponRedemptions.email, email.toLowerCase())),
    );
  return r?.n ?? 0;
}

export interface CartLineView {
  id: string;
  productId: string;
  productSlug: string;
  productTitle: string;
  variantId: string;
  variantTitle: string;
  sku: string;
  quantity: number;
  minQuantity: number;
  listUnitPriceCents: number;
  unitPriceCents: number;
  /** Extras charged once for the line. Included in the total. */
  onceCents: number;
  lineTotalCents: number;
  /** The choices as the customer reads them, and as stored. */
  selections: OrderSelection[];
  cartSelections: CartSelections;
  image: MediaRef | null;
  /** Null uses the store's default notice. */
  leadTimeDays: number | null;
  deliveryOnly: boolean;
  stock: { tone: "ok" | "low" | "out" | "lead"; text: string };
  /** Set when the line cannot be bought as it stands. */
  problem: string | null;
}

export interface CartView {
  id: string;
  email: string;
  phone: string;
  firstName: string;
  whatsappOptIn: boolean;
  customerId: string | null;
  lines: CartLineView[];
  itemCount: number;
  coupon: { code: string; ok: boolean; message: string; freeShipping: boolean } | null;
  totals: Totals;
  freeShipping: { enabled: boolean; remainingCents: number; thresholdCents: number };
  minimumOrderCents: number;
  hasProblems: boolean;
}

/**
 * Load and price a cart. `email` overrides the cart's own email for per-customer coupon limits
 * (checkout passes what the customer typed). Shipping is added by checkout.
 */
export async function loadCart(
  db: DbOrTx,
  cartId: string,
  opts: { email?: string; shippingCents?: number; now?: Date } = {},
): Promise<CartView | null> {
  const [cart] = await db
    .select()
    .from(T.carts)
    .where(and(eq(T.carts.id, cartId), eq(T.carts.status, "active")));
  if (!cart) return null;
  const rows = await db
    .select({ l: T.cartLines, v: T.variants, p: T.products })
    .from(T.cartLines)
    .innerJoin(T.variants, eq(T.variants.id, T.cartLines.variantId))
    .innerJoin(T.products, eq(T.products.id, T.variants.productId))
    .where(eq(T.cartLines.cartId, cartId))
    .orderBy(asc(T.cartLines.createdAt));
  const productIds = [...new Set(rows.map((r) => r.p.id))];
  const [breakRows, imageRows, sets, settings] = await Promise.all([
    productIds.length
      ? db.select().from(T.priceBreaks).where(inArray(T.priceBreaks.productId, productIds))
      : Promise.resolve([]),
    productIds.length
      ? db
          .select({
            productId: T.productImages.productId,
            optionValue: T.productImages.optionValue,
            media: T.media,
          })
          .from(T.productImages)
          .innerJoin(T.media, eq(T.media.id, T.productImages.mediaId))
          .where(inArray(T.productImages.productId, productIds))
          .orderBy(asc(T.productImages.position))
      : Promise.resolve([]),
    optionSetsFor(db, productIds),
    Promise.all([
      getSetting(db, "fulfilment.free_delivery"),
      getSetting(db, "tax.vat"),
      getSetting(db, "orders.limits"),
      getSetting(db, "inventory.defaults"),
    ]),
  ]);
  const [freeRule, vat, limits, invDefaults] = settings;
  const breaks = new Map<string, { minQty: number; unitPriceCents: number }[]>();
  for (const b of breakRows) breaks.set(b.productId, [...(breaks.get(b.productId) ?? []), b]);

  const chosen = rows.map((r) =>
    resolveSelections(sets.get(r.p.id) ?? [], r.l.selections, {
      variantId: r.v.id,
      variantPriceCents: r.v.priceCents,
      quantity: r.l.quantity,
    }),
  );
  const priced = priceLines(
    rows.map((r, i) => ({
      id: r.l.id,
      productId: r.p.id,
      quantity: r.l.quantity,
      variantPriceCents: r.v.priceCents,
      eachCents: chosen[i]!.eachCents,
      onceCents: chosen[i]!.onceCents,
    })),
    breaks,
  );
  const unitsByVariant = new Map<string, number>();
  for (const r of rows) unitsByVariant.set(r.v.id, (unitsByVariant.get(r.v.id) ?? 0) + r.l.quantity);

  const lines: CartLineView[] = rows.map((r, i) => {
    const pr = priced[i]!;
    const sel = chosen[i]!;
    const img =
      imageRows.find(
        (x) => x.productId === r.p.id && x.optionValue && Object.values(r.v.options).includes(x.optionValue),
      ) ?? imageRows.find((x) => x.productId === r.p.id);
    let problem: string | null = null;
    if (!r.v.active || r.p.status !== "active") problem = "No longer available. Please remove it.";
    else if ((unitsByVariant.get(r.v.id) ?? 0) > availableQuantity(r.v)) {
      const a = availableQuantity(r.v);
      problem = a <= 0 ? "Sold out. Please remove it." : `Only ${a} available. Please lower the quantity.`;
    } else if (r.l.quantity < r.p.minQuantity) problem = belowMinimum(r.p.title, r.p.minQuantity);
    else if (Object.keys(sel.problems).length)
      problem = `${Object.values(sel.problems)[0]} Remove it and add it again.`;
    return {
      id: r.l.id,
      productId: r.p.id,
      productSlug: r.p.slug,
      productTitle: r.p.title,
      variantId: r.v.id,
      variantTitle: r.v.title === "Default" ? "" : r.v.title,
      sku: r.v.sku,
      quantity: r.l.quantity,
      minQuantity: r.p.minQuantity,
      listUnitPriceCents: pr.listUnitPriceCents,
      unitPriceCents: pr.unitPriceCents,
      onceCents: pr.onceCents,
      lineTotalCents: pr.lineTotalCents,
      selections: sel.display,
      cartSelections: sel.clean,
      image: img
        ? {
            id: img.media.id,
            widths: img.media.widths,
            width: img.media.width,
            height: img.media.height,
            alt: r.p.title,
          }
        : null,
      leadTimeDays: r.p.leadTimeDays,
      deliveryOnly: r.p.deliveryOnly,
      stock: stockMessage(r.v, r.v.lowStockThreshold ?? invDefaults.lowStockThreshold),
      problem,
    };
  });

  const subtotal = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  let discount = 0;
  let couponView: CartView["coupon"] = null;
  if (cart.couponCode) {
    const c = await findCoupon(db, cart.couponCode);
    if (!c)
      couponView = {
        code: cart.couponCode,
        ok: false,
        message: "This code no longer exists.",
        freeShipping: false,
      };
    else {
      const res = evaluateCoupon(await couponRule(db, c), {
        lines,
        now: opts.now ?? new Date(),
        usesByThisCustomer: await couponUses(db, c.id, opts.email ?? cart.email),
      });
      discount = res.discountCents;
      couponView = {
        code: c.code,
        ok: res.ok,
        message: res.ok
          ? res.freeShipping
            ? "Free delivery applied"
            : "Discount applied"
          : (res.reason ?? "Not valid"),
        freeShipping: res.freeShipping,
      };
    }
  }
  const totals = computeTotals({
    subtotalCents: subtotal,
    discountCents: discount,
    shippingCents: opts.shippingCents ?? 0,
    vat,
  });
  const fs = freeShipping(freeRule, totals.subtotalCents - totals.discountCents);
  return {
    id: cart.id,
    email: cart.email,
    phone: cart.phone,
    firstName: cart.firstName,
    whatsappOptIn: cart.whatsappOptIn,
    customerId: cart.customerId,
    lines,
    itemCount: lines.reduce((s, l) => s + l.quantity, 0),
    coupon: couponView,
    totals,
    freeShipping: {
      enabled: freeRule.enabled,
      remainingCents: fs.remainingCents,
      thresholdCents: freeRule.thresholdCents,
    },
    minimumOrderCents: limits.minimumOrderCents,
    hasProblems: lines.some((l) => l.problem !== null),
  };
}

export async function applyCouponCode(db: DbOrTx, cartId: string, code: string): Promise<string> {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) {
    await db.update(T.carts).set({ couponCode: null }).where(eq(T.carts.id, cartId));
    return "Code removed";
  }
  const c = await findCoupon(db, trimmed);
  if (!c?.active) throw new CartError("That code is not valid.");
  await db
    .update(T.carts)
    .set({ couponCode: c.code, lastActivityAt: new Date() })
    .where(eq(T.carts.id, cartId));
  const view = await loadCart(db, cartId);
  if (view?.coupon && !view.coupon.ok) {
    await db.update(T.carts).set({ couponCode: null }).where(eq(T.carts.id, cartId));
    throw new CartError(view.coupon.message);
  }
  return view?.coupon?.message ?? "Code applied";
}
