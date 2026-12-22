import { boolean, date, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { DELIVERY_METHODS } from "./commerce";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Days the bakery is closed or full, on top of weekly closing days and public holidays. */
export const blockedDates = pgTable("blocked_dates", {
  day: date("day").primaryKey(),
  reason: text("reason").notNull().default(""),
  createdAt: ts("created_at").notNull().defaultNow(),
}).enableRLS();

/** Road distances already looked up, so the same address is not paid for twice. */
export const distanceCache = pgTable("distance_cache", {
  /** Hash of the studio address and the destination. */
  key: text("key").primaryKey(),
  metres: integer("metres").notNull(),
  expiresAt: ts("expires_at").notNull(),
}).enableRLS();

/**
 * Delivery prices offered at checkout, kept server-side. The customer picks a quote id, so the
 * amount charged is the amount we worked out, never a number posted by the browser.
 */
export const checkoutQuotes = pgTable(
  "checkout_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cartId: uuid("cart_id").notNull(),
    method: text("method", { enum: DELIVERY_METHODS }).notNull(),
    serviceName: text("service_name").notNull(),
    amountCents: integer("amount_cents").notNull(),
    distanceTenthsKm: integer("distance_tenths_km"),
    /** True when the map service did not answer and the trip has to be priced by hand. */
    unpriced: boolean("unpriced").notNull().default(false),
    addressKey: text("address_key").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("checkout_quotes_cart_idx").on(t.cartId)],
).enableRLS();
