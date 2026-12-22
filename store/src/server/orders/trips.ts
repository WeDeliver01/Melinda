import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { computeTotals } from "@/server/cart/pricing";
import { enqueue } from "@/server/jobs/queue";
import { getSetting } from "@/server/settings/service";
import { formatMoney } from "@/ui/format";
import { addOrderEvent } from "./events";
import { OrderError } from "./lifecycle";
import { nextNumber } from "./numbering";

/**
 * Special trips: an order for an address outside the delivery area. The customer has already paid
 * for the order. The bakery quotes the drive, which becomes a small order of its own with its own
 * payment link, or declines it.
 */
const T = schema;

async function openTrip(db: DbOrTx, orderId: string) {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId)).for("update");
  if (o?.delivery?.method !== "special_trip") throw new OrderError("This order is not a special trip.");
  if (o.status === "cancelled") throw new OrderError("This order is cancelled.");
  if (o.paymentStatus === "unpaid") throw new OrderError("The customer has not paid for the order yet.");
  return o;
}

export async function quoteTrip(
  db: DbOrTx,
  actor: Actor,
  orderId: string,
  input: { feeCents: number; message: string },
  now = new Date(),
): Promise<{ orderId: string; number: string }> {
  if (!Number.isInteger(input.feeCents) || input.feeCents < 100)
    throw new OrderError("Enter the fee for the trip.", { fee: "Enter an amount" });
  const o = await openTrip(db, orderId);
  if (o.tripStatus === "paid") throw new OrderError("The trip is already paid.");
  if (o.tripStatus === "quoted")
    throw new OrderError("A trip quote is already open. Cancel that order to send a new one.");
  const [vat, pricing] = await Promise.all([
    getSetting(db, "tax.vat"),
    getSetting(db, "fulfilment.delivery"),
  ]);
  const totals = computeTotals({
    subtotalCents: input.feeCents,
    discountCents: 0,
    shippingCents: 0,
    vat,
  });
  const number = await nextNumber(db, "order", now);
  const expiresAt = new Date(now.getTime() + pricing.tripPaymentDays * 86_400_000);
  const message = input.message.trim().slice(0, 1_000);
  const [child] = await db
    .insert(T.orders)
    .values({
      number,
      accessToken: randomBytes(24).toString("base64url"),
      customerId: o.customerId,
      email: o.email,
      phone: o.phone,
      firstName: o.firstName,
      lastName: o.lastName,
      status: "pending_payment",
      paymentMethod: null,
      delivery: null,
      ...totals,
      customerNote: "",
      source: "trip",
      parentOrderId: o.id,
      expiresAt,
      createdAt: now,
    })
    .returning({ id: T.orders.id });
  await db.insert(T.orderLines).values({
    orderId: child!.id,
    productTitle: `Special trip delivery for order ${o.number}`,
    variantTitle: "",
    sku: "",
    quantity: 1,
    listUnitPriceCents: input.feeCents,
    unitPriceCents: input.feeCents,
    lineTotalCents: input.feeCents,
    position: 0,
  });
  await db.update(T.orders).set({ tripStatus: "quoted", updatedAt: now }).where(eq(T.orders.id, o.id));
  await addOrderEvent(db, child!.id, "placed", `Special trip for ${o.number} sent for payment`, {
    visibleToCustomer: true,
  });
  await addOrderEvent(db, o.id, "trip_quoted", `Special trip quoted at ${formatMoney(input.feeCents)}`, {
    actorEmail: actor.email,
    visibleToCustomer: true,
    data: { orderId: child!.id, number },
  });
  await enqueue(
    db,
    "order.expire",
    { orderId: child!.id },
    { runAt: expiresAt, dedupeKey: `order.expire:${child!.id}` },
  );
  await enqueue(
    db,
    "notify.email",
    { template: "trip_quoted", orderId: child!.id, vars: { parentNumber: o.number, message } },
    { dedupeKey: `email:trip_quoted:${child!.id}` },
  );
  await audit(db, actor, {
    action: "order.trip_quoted",
    entityType: "order",
    entityId: o.id,
    after: { feeCents: input.feeCents, number },
  });
  return { orderId: child!.id, number };
}

/** Say no to the drive. Refunding or changing to collection is then agreed with the customer. */
export async function declineTrip(db: DbOrTx, actor: Actor, orderId: string, rawMessage: string) {
  const message = rawMessage.trim().slice(0, 1_000);
  if (message.length < 5)
    throw new OrderError("Tell the customer what happens next.", { message: "Required" });
  const o = await openTrip(db, orderId);
  if (o.tripStatus !== "requested") throw new OrderError("This trip has already been answered.");
  await db
    .update(T.orders)
    .set({ tripStatus: "declined", updatedAt: new Date() })
    .where(eq(T.orders.id, o.id));
  await addOrderEvent(db, o.id, "trip_declined", "We cannot make the special trip", {
    actorEmail: actor.email,
    visibleToCustomer: true,
  });
  await enqueue(
    db,
    "notify.email",
    { template: "trip_declined", orderId: o.id, vars: { message } },
    { dedupeKey: `email:trip_declined:${o.id}` },
  );
  await audit(db, actor, {
    action: "order.trip_declined",
    entityType: "order",
    entityId: o.id,
    after: { message },
  });
}
