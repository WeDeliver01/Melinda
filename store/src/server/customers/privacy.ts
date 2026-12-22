import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { OrderStatus } from "@/db/schema/commerce";
import { queueOperandisOrders } from "@/server/analytics/operandis";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";
import { deleteUploadsOf } from "@/server/media/uploads";

const T = schema;

/** Orders still in progress. A customer with one of these cannot be erased until it is finished. */
export const OPEN_ORDER_STATUSES: OrderStatus[] = [
  "pending_payment",
  "awaiting_eft",
  "processing",
  "ready_for_pickup",
  "shipped",
];

const erasedEmail = (customerId: string) => `erased-${customerId}@erased.invalid`;

/**
 * Everything the store holds about a customer, for a POPIA access request. Plain JSON the customer
 * can read. Internal notes are left out of the customer's own download and included for the admin.
 */
export async function exportCustomerData(
  db: DbOrTx,
  customerId: string,
  opts: { includeInternal?: boolean } = {},
) {
  const [c] = await db.select().from(T.customers).where(eq(T.customers.id, customerId));
  if (!c) throw new UserError("That customer was not found.");
  const [addresses, consents, wishlist, orders, reviews, quotes, messages] = await Promise.all([
    db.select().from(T.addresses).where(eq(T.addresses.customerId, customerId)),
    db
      .select()
      .from(T.consents)
      .where(eq(T.consents.customerId, customerId))
      .orderBy(asc(T.consents.createdAt)),
    db
      .select({ product: T.products.title, addedAt: T.wishlistItems.createdAt })
      .from(T.wishlistItems)
      .innerJoin(T.products, eq(T.products.id, T.wishlistItems.productId))
      .where(eq(T.wishlistItems.customerId, customerId)),
    db.select().from(T.orders).where(eq(T.orders.customerId, customerId)).orderBy(asc(T.orders.createdAt)),
    db
      .select()
      .from(T.reviews)
      .where(or(eq(T.reviews.customerId, customerId), eq(T.reviews.email, c.email))),
    db.select().from(T.quoteRequests).where(eq(T.quoteRequests.email, c.email)),
    db
      .select({
        channel: T.notificationsLog.channel,
        template: T.notificationsLog.template,
        subject: T.notificationsLog.subject,
        status: T.notificationsLog.status,
        createdAt: T.notificationsLog.createdAt,
      })
      .from(T.notificationsLog)
      .where(
        c.phone
          ? inArray(T.notificationsLog.recipient, [c.email, c.phone])
          : eq(T.notificationsLog.recipient, c.email),
      ),
  ]);
  const lines = orders.length
    ? await db
        .select()
        .from(T.orderLines)
        .where(
          inArray(
            T.orderLines.orderId,
            orders.map((o) => o.id),
          ),
        )
    : [];

  return {
    exportedAt: new Date().toISOString(),
    customer: {
      email: c.email,
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phone,
      hasAccount: Boolean(c.userId),
      whatsappOptIn: c.whatsappOptIn,
      whatsappOptInAt: c.whatsappOptInAt,
      acceptedTermsAt: c.acceptedTermsAt,
      createdAt: c.createdAt,
      ...(opts.includeInternal ? { internalNotes: c.notes, erasedAt: c.erasedAt } : {}),
    },
    consents: consents.map((x) => ({
      kind: x.kind,
      granted: x.granted,
      source: x.source,
      ip: x.ip,
      at: x.createdAt,
    })),
    addresses: addresses.map((a) => ({ ...a.address, isDefault: a.isDefault })),
    wishlist,
    orders: orders.map((o) => ({
      number: o.number,
      placedAt: o.createdAt,
      status: o.status,
      paymentStatus: o.paymentStatus,
      paymentMethod: o.paymentMethod,
      email: o.email,
      phone: o.phone,
      name: `${o.firstName} ${o.lastName}`.trim(),
      delivery: o.delivery,
      fulfilDate: o.fulfilDate,
      fulfilSlot: o.fulfilSlot,
      shippingAddress: o.shippingAddress,
      billingAddress: o.billingAddress,
      totalCents: o.totalCents,
      refundedCents: o.refundedCents,
      note: o.customerNote,
      ip: o.ip,
      items: lines
        .filter((l) => l.orderId === o.id)
        .map((l) => ({
          product: l.productTitle,
          variant: l.variantTitle,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          selections: l.selections,
        })),
    })),
    reviews: reviews.map((r) => ({
      rating: r.rating,
      title: r.title,
      body: r.body,
      status: r.status,
      at: r.createdAt,
    })),
    quoteRequests: quotes.map((q) => ({
      number: q.number,
      organisation: q.organisation,
      details: q.details,
      occasion: q.occasion,
      venue: q.venue,
      status: q.status,
      at: q.createdAt,
    })),
    messages,
  };
}

/**
 * POPIA erasure. Personal details are removed everywhere the store keeps them; orders keep their
 * numbers, items and amounts for the accounting records the law requires, without a name or
 * address. Refused while an order is still in progress, so nobody loses a cake.
 * Returns the sign-in that was unlinked, if any.
 */
export async function eraseCustomer(
  db: DbOrTx,
  actor: Actor,
  customerId: string,
  source: "admin" | "customer",
): Promise<{ userId: string | null }> {
  const [c] = await db.select().from(T.customers).where(eq(T.customers.id, customerId)).for("update");
  if (!c) throw new UserError("That customer was not found.");
  if (c.erasedAt) throw new UserError("This customer's details were already erased.");
  const open = await db
    .select({ number: T.orders.number })
    .from(T.orders)
    .where(
      and(
        or(eq(T.orders.customerId, customerId), eq(T.orders.email, c.email)),
        inArray(T.orders.status, OPEN_ORDER_STATUSES),
      ),
    );
  if (open.length) {
    throw new UserError(
      source === "customer"
        ? `Order ${open.map((o) => o.number).join(", ")} is still in progress. You can delete your account once it is complete.`
        : `Finish or cancel ${open.map((o) => o.number).join(", ")} first.`,
    );
  }
  const placeholder = erasedEmail(customerId);
  const now = new Date();
  const owned = or(eq(T.orders.customerId, customerId), eq(T.orders.email, c.email));

  const erasedOrders = await db
    .update(T.orders)
    .set({
      email: placeholder,
      phone: "",
      firstName: "Erased",
      lastName: "",
      shippingAddress: null,
      customerNote: "",
      ip: null,
      billingAddress: null,
      delivery: sql`${T.orders.delivery} - 'recipient'`,
      updatedAt: now,
    })
    .where(owned)
    .returning({ id: T.orders.id });
  await db
    .update(T.carts)
    .set({ email: "", phone: "", firstName: "", recoveryOptOut: true })
    .where(or(eq(T.carts.customerId, customerId), eq(T.carts.email, c.email)));
  await db.delete(T.addresses).where(eq(T.addresses.customerId, customerId));
  await db.delete(T.wishlistItems).where(eq(T.wishlistItems.customerId, customerId));
  await db
    .update(T.reviews)
    .set({ name: "A customer", email: "" })
    .where(or(eq(T.reviews.customerId, customerId), eq(T.reviews.email, c.email)));
  const erasedQuotes = await db
    .update(T.quoteRequests)
    .set({
      name: "Erased",
      email: placeholder,
      phone: "",
      organisation: "",
      venue: "",
      details: "",
      photoIds: [],
    })
    .where(eq(T.quoteRequests.email, c.email))
    .returning({ id: T.quoteRequests.id });
  await deleteUploadsOf(
    db,
    [...erasedOrders, ...erasedQuotes].map((x) => x.id),
  );
  await db
    .update(T.notificationsLog)
    .set({ recipient: "erased" })
    .where(
      c.phone
        ? inArray(T.notificationsLog.recipient, [c.email, c.phone])
        : eq(T.notificationsLog.recipient, c.email),
    );
  await db.update(T.consents).set({ ip: null }).where(eq(T.consents.customerId, customerId));
  await db
    .update(T.customers)
    .set({
      email: placeholder,
      firstName: "",
      lastName: "",
      phone: "",
      notes: "",
      whatsappOptIn: false,
      whatsappOptInAt: null,
      userId: null,
      erasedAt: now,
      updatedAt: now,
    })
    .where(eq(T.customers.id, customerId));
  // Operandis holds a copy of each order: send the erased versions so it drops the name and email.
  await queueOperandisOrders(
    db,
    erasedOrders.map((o) => o.id),
  );
  await audit(db, actor, {
    action: source === "customer" ? "customer.erase_self" : "customer.erase",
    entityType: "customer",
    entityId: customerId,
    after: { erasedAt: now.toISOString() },
  });

  await db.delete(T.authCodes).where(eq(T.authCodes.email, c.email));
  if (c.userId) await deleteAuthUser(db, c.userId);
  return { userId: c.userId };
}

/** Remove the sign-in and every open session. Staff who also shopped keep their admin account. */
async function deleteAuthUser(db: DbOrTx, userId: string) {
  const [staff] = await db
    .select({ id: T.staffMembers.userId })
    .from(T.staffMembers)
    .where(eq(T.staffMembers.userId, userId));
  if (!staff) await db.delete(T.authUsers).where(eq(T.authUsers.id, userId));
}
