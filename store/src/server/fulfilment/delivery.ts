import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { Address, DeliveryMethod, DeliverySelection } from "@/db/schema/commerce";
import { freeShipping } from "@/server/cart/pricing";
import type { CartView } from "@/server/cart/service";
import { UserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { getSetting } from "@/server/settings/service";
import { deliveryFeeCents, tenthsOfKm } from "./fee";
import { NoRouteError, roadDistance } from "./maps";

const QUOTE_MINUTES = 60;

/** What the customer sees. Never holds the distance or the rate per km. */
export interface DeliveryOption {
  quoteId: string;
  method: DeliveryMethod;
  serviceName: string;
  amountCents: number;
  /** Price before a free-delivery rule applied. */
  listAmountCents: number;
  detail: string;
}

export interface DeliveryChoices {
  options: DeliveryOption[];
  /** Why there is no delivery option, when an address was given and we do not deliver there. */
  message: string | null;
}

export function addressKey(a: Address | null): string {
  if (!a) return "none";
  const norm = [a.line1, a.suburb ?? "", a.city, a.province, a.postalCode]
    .map((s) => s.trim().toLowerCase().replace(/\s+/g, " "))
    .join("|");
  return createHash("sha256").update(norm).digest("hex").slice(0, 32);
}

/** The address as sent to the map. The unit or complex is left out: it confuses the look-up. */
export function mapAddress(a: Address): string {
  return [a.line1, a.suburb, a.city, a.province, a.postalCode, "South Africa"].filter(Boolean).join(", ");
}

type Priced = {
  method: DeliveryMethod;
  serviceName: string;
  amountCents: number;
  detail: string;
  distanceTenthsKm?: number;
  unpriced?: boolean;
};

/**
 * Collection, delivery and special trips for a bag and address. Each option is stored as a quote
 * that the order must name, so what is charged is what we worked out here.
 */
export async function getDeliveryChoices(
  db: DbOrTx,
  cart: CartView,
  address: Address | null,
): Promise<DeliveryChoices> {
  const [studio, collection, pricing, freeRule] = await Promise.all([
    getSetting(db, "fulfilment.studio"),
    getSetting(db, "fulfilment.collection"),
    getSetting(db, "fulfilment.delivery"),
    getSetting(db, "fulfilment.free_delivery"),
  ]);
  const found: Priced[] = [];
  let message: string | null = null;
  const deliveryOnly = cart.lines.filter((l) => l.deliveryOnly);

  if (address && pricing.enabled) {
    let metres: number | null = null;
    let noRoute = false;
    try {
      if (studio.address) metres = await roadDistance(db, studio.address, mapAddress(address));
    } catch (err) {
      noRoute = err instanceof NoRouteError;
      if (!noRoute) logger.warn({ err }, "distance look-up failed, offering a special trip instead");
    }
    const tenths = metres === null ? undefined : tenthsOfKm(metres);
    if (tenths !== undefined && tenths <= pricing.maxKm * 10) {
      found.push({
        method: "delivery",
        serviceName: "Delivery to your door",
        amountCents: deliveryFeeCents(tenths, pricing),
        detail: "We deliver it ourselves, on the day and time you choose.",
        distanceTenthsKm: tenths,
      });
    } else if (pricing.specialTrips) {
      const beyond = tenths !== undefined;
      found.push({
        method: "special_trip",
        serviceName: "Special trip delivery",
        amountCents: 0,
        detail: beyond
          ? `Your address is outside our ${pricing.maxKm} km delivery area. Pay for your order now and we will send you a quote for the trip.`
          : "Pay for your order now and we will confirm the delivery fee with you.",
        distanceTenthsKm: tenths,
        unpriced: !beyond,
      });
      if (noRoute)
        message =
          "We could not find that address on the map. Check it, or carry on and we will confirm the fee.";
    } else {
      message =
        tenths !== undefined
          ? `Sorry, we only deliver within ${pricing.maxKm} km of our kitchen.`
          : "We could not work out delivery to that address. Check it, or contact us.";
    }
  }
  if (collection.enabled && !deliveryOnly.length)
    found.push({
      method: "pickup",
      serviceName: "Collect from our studio",
      amountCents: 0,
      detail: `${studio.area}. We email you the street address once your order is confirmed.`,
    });

  const after = cart.totals.subtotalCents - cart.totals.discountCents;
  const free =
    Boolean(cart.coupon?.ok && cart.coupon.freeShipping) || freeShipping(freeRule, after).qualifies;
  const priced = found.map((f) => ({
    ...f,
    charged: f.method === "delivery" && free ? 0 : f.amountCents,
  }));
  const expiresAt = new Date(Date.now() + QUOTE_MINUTES * 60_000);
  const ids = priced.length
    ? await db
        .insert(schema.checkoutQuotes)
        .values(
          priced.map((f) => ({
            cartId: cart.id,
            method: f.method,
            serviceName: f.serviceName,
            amountCents: f.charged,
            distanceTenthsKm: f.distanceTenthsKm ?? null,
            unpriced: f.unpriced ?? false,
            addressKey: f.method === "pickup" ? "none" : addressKey(address),
            expiresAt,
          })),
        )
        .returning({ id: schema.checkoutQuotes.id })
    : [];
  return {
    message,
    options: priced.map((f, i) => ({
      quoteId: ids[i]!.id,
      method: f.method,
      serviceName: f.serviceName,
      amountCents: f.charged,
      listAmountCents: f.amountCents,
      detail: f.detail,
    })),
  };
}

/** The quote the customer picked, checked against the bag and address it was made for. */
export async function claimQuote(
  db: DbOrTx,
  quoteId: string,
  cart: CartView,
  address: Address | null,
): Promise<DeliverySelection> {
  const [q] = await db
    .select()
    .from(schema.checkoutQuotes)
    .where(
      and(
        eq(schema.checkoutQuotes.id, quoteId),
        eq(schema.checkoutQuotes.cartId, cart.id),
        gt(schema.checkoutQuotes.expiresAt, new Date()),
      ),
    );
  if (!q) throw new UserError("Delivery prices have expired. Please choose delivery again.");
  if (q.method === "pickup") {
    const fixed = cart.lines.find((l) => l.deliveryOnly);
    if (fixed) throw new UserError(`${fixed.productTitle} can only be delivered. Please choose delivery.`);
  } else if (q.addressKey !== addressKey(address))
    throw new UserError("Your address changed. Please choose delivery again.");
  return {
    method: q.method,
    serviceName: q.serviceName,
    amountCents: q.amountCents,
    ...(q.distanceTenthsKm !== null ? { distanceTenthsKm: q.distanceTenthsKm } : {}),
  };
}
