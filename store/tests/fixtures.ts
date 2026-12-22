import { eq } from "drizzle-orm";
import type { z } from "zod";
import { type Db, schema } from "@/db/client";
import { loadCart } from "@/server/cart/service";
import { createProduct, setOptions, updateProduct } from "@/server/catalog/admin";
import { addressKey } from "@/server/fulfilment/delivery";
import { scheduleFor } from "@/server/fulfilment/schedule";
import { type addressSchema, type CheckoutInput, createOrderFromCart } from "@/server/orders/create";
import { actor } from "./helpers";

type Address = z.output<typeof addressSchema>;

export const CATALOG_TABLES = [
  "products",
  "variants",
  "product_options",
  "option_sets",
  "product_option_sets",
  "inventory_movements",
  "price_breaks",
  "collections",
  "collection_products",
  "product_images",
  "media",
  "audit_log",
];

export const COMMERCE_TABLES = [
  ...CATALOG_TABLES,
  "carts",
  "cart_lines",
  "uploads",
  "orders",
  "order_lines",
  "order_events",
  "stock_reservations",
  "payments",
  "refunds",
  "coupons",
  "coupon_redemptions",
  "order_counters",
  "customers",
  "addresses",
  "wishlist_items",
  "checkout_quotes",
  "distance_cache",
  "blocked_dates",
  "jobs",
  "settings",
  "notifications_log",
  "integration_configs",
  "webhook_inbox",
  "api_call_log",
  "system_events",
  "reviews",
  "quote_requests",
  "analytics_events",
  "notification_templates",
  "consents",
  "pages",
  "page_versions",
  "announcements",
  "faqs",
  "navigation_menus",
];

export const core = (over: Record<string, unknown> = {}) => ({
  title: "Vanilla Celebration Cake",
  status: "draft",
  subtitle: "",
  description: "Three layers with buttercream.",
  tags: ["cakes"],
  featured: false,
  seoTitle: "",
  seoDescription: "",
  minQuantity: 1,
  leadTimeDays: null,
  deliveryOnly: false,
  sortOrder: 0,
  ...over,
});

/** An active cake in sizes S and M at R350, with counted stock so stock rules can be tested. */
export async function makeCake(db: Db, over: Record<string, unknown> = {}, stock = 10) {
  const id = await createProduct(db, actor, core(over), 35_000);
  await setOptions(db, actor, id, [{ name: "Size", values: ["S", "M"] }]);
  await db
    .update(schema.variants)
    .set({ onHand: stock, stockMode: "tracked" })
    .where(eq(schema.variants.productId, id));
  await updateProduct(db, actor, id, core({ ...over, status: "active" }));
  const variants = await db
    .select()
    .from(schema.variants)
    .where(eq(schema.variants.productId, id))
    .orderBy(schema.variants.position);
  return { id, variants };
}

export const testAddress: Address = {
  firstName: "Thandi",
  lastName: "Mokoena",
  phone: "0821234567",
  line1: "12 Church Street",
  city: "Pretoria",
  province: "Gauteng",
  postalCode: "0002",
};

/** A priced delivery as the checkout stores it, without asking Google for the distance. */
export async function deliveryQuote(db: Db, cartId: string, address: Address, amountCents = 12_000) {
  const [q] = await db
    .insert(schema.checkoutQuotes)
    .values({
      cartId,
      method: "delivery",
      serviceName: "Delivery to your door",
      amountCents,
      distanceTenthsKm: 40,
      addressKey: addressKey(address),
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning({ id: schema.checkoutQuotes.id });
  return q!.id;
}

/** The first day and time the store offers for this bag. */
export async function firstSlot(db: Db, cartId: string, method: "delivery" | "pickup" = "delivery") {
  const cart = await loadCart(db, cartId);
  const s = await scheduleFor(db, method, cart?.lines ?? []);
  const day = s.days[0]!;
  const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][
    new Date(`${day}T00:00:00Z`).getUTCDay()
  ]!;
  return { fulfilDate: day, fulfilSlot: s.slots[weekday]![0]! };
}

/** Check a bag out: R120 delivery on the first open day, by EFT, unless told otherwise. */
export async function placeOrder(
  db: Db,
  cartId: string,
  over: Partial<CheckoutInput> = {},
  ctx: Parameters<typeof createOrderFromCart>[3] = {},
) {
  const address = (over.address ?? testAddress) as Address;
  const quoteId = over.quoteId ?? (await deliveryQuote(db, cartId, address));
  const slot = await firstSlot(db, cartId, over.address === null ? "pickup" : "delivery");
  return db.transaction((tx) =>
    createOrderFromCart(
      tx,
      cartId,
      {
        email: "thandi@example.com",
        phone: "0821234567",
        firstName: "Thandi",
        lastName: "Mokoena",
        address,
        paymentMethod: "eft",
        acceptTerms: true,
        ...slot,
        ...over,
        quoteId,
      },
      ctx,
    ),
  );
}
