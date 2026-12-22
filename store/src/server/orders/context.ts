import { asc, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { DeliveryMethod } from "@/db/schema/commerce";
import { env } from "@/env";
import { formatDay, formatSlot } from "@/server/fulfilment/calendar";
import { escapeHtml } from "@/server/notifications/templates";
import { PAYMENT_LABELS } from "@/server/payments/methods";
import { getSetting } from "@/server/settings/service";
import { formatMoney } from "@/ui/format";

const T = schema;

/** Site-relative link to the customer's private order page. */
export function orderPath(o: { number: string; accessToken: string }): string {
  return `/orders/${o.number}?t=${o.accessToken}`;
}

/** Absolute link, for emails and payment gateways. */
export function orderUrl(o: { number: string; accessToken: string }): string {
  return `${env().APP_URL}${orderPath(o)}`;
}

export const DELIVERY_LABELS: Record<DeliveryMethod, string> = {
  delivery: "Delivery to your door",
  pickup: "Collect from our studio",
  special_trip: "Special trip delivery",
};

type OrderRow = typeof T.orders.$inferSelect;

/** "Saturday, 9 January 2027, 09:00 to 10:00" */
export function fulfilmentWhen(o: Pick<OrderRow, "fulfilDate" | "fulfilSlot">): string {
  return [formatDay(o.fulfilDate), o.fulfilSlot ? formatSlot(o.fulfilSlot) : ""].filter(Boolean).join(", ");
}

/** What the delivery line of an order says: an amount, or how the trip fee stands. */
export function deliveryCostText(o: Pick<OrderRow, "delivery" | "shippingCents" | "tripStatus">): string {
  if (o.shippingCents) return formatMoney(o.shippingCents);
  if (o.delivery?.method !== "special_trip") return "Free";
  return o.tripStatus === "paid" ? "Paid separately" : "To be quoted";
}

/** Variables and prepared blocks for order emails, read fresh when the email is sent. */
export async function orderEmailContext(db: DbOrTx, orderId: string) {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId));
  if (!o) return null;
  const lines = await db
    .select()
    .from(T.orderLines)
    .where(eq(T.orderLines.orderId, orderId))
    .orderBy(asc(T.orderLines.position));
  const [bank, studio, collection, windowSetting] = await Promise.all([
    getSetting(db, "store.eft_bank_details"),
    getSetting(db, "fulfilment.studio"),
    getSetting(db, "fulfilment.collection"),
    getSetting(db, "orders.payment_window"),
  ]);
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:4px 0;color:#6e6e73">${escapeHtml(label)}</td><td style="padding:4px 0;text-align:right${strong ? ";font-weight:600" : ""}">${escapeHtml(value)}</td></tr>`;
  const lineHtml = lines
    .map((l) => {
      const extras = [
        l.variantTitle,
        ...l.selections.map((x) => `${x.label}: ${x.value}`),
      ]
        .filter(Boolean)
        .map((x) => `<div style="font-size:13px;color:#6e6e73">${escapeHtml(x)}</div>`)
        .join("");
      return `<tr><td style="padding:10px 0;border-top:1px solid #e5e5ea;">${escapeHtml(l.productTitle)} × ${l.quantity}${extras}</td><td style="padding:10px 0;border-top:1px solid #e5e5ea;text-align:right;vertical-align:top">${formatMoney(l.lineTotalCents)}</td></tr>`;
    })
    .join("");
  const totals = [
    row("Subtotal", formatMoney(o.subtotalCents)),
    o.discountCents
      ? row(`Discount${o.couponCode ? ` (${o.couponCode})` : ""}`, `-${formatMoney(o.discountCents)}`)
      : "",
    o.delivery ? row(DELIVERY_LABELS[o.delivery.method], deliveryCostText(o)) : "",
    row("Total", formatMoney(o.totalCents), true),
    o.taxCents ? row("Includes VAT", formatMoney(o.taxCents)) : "",
  ].join("");
  const orderSummary = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 20px">${lineHtml}<tr><td colspan="2" style="border-top:1px solid #e5e5ea;padding-top:8px"></td></tr>${totals}</table>`;
  const orderSummaryText = [
    ...lines.flatMap((l) => [
      `${l.productTitle}${l.variantTitle ? ` (${l.variantTitle})` : ""} x ${l.quantity}: ${formatMoney(l.lineTotalCents)}`,
      ...l.selections.map((x) => `  ${x.label}: ${x.value}`),
    ]),
    ...(o.delivery ? [`${DELIVERY_LABELS[o.delivery.method]}: ${deliveryCostText(o)}`] : []),
    `Total: ${formatMoney(o.totalCents)}`,
  ].join("\n");
  const eftDetails = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;background:#f8f9f4;padding:16px;margin:8px 0 20px">${[
    row("Account holder", bank.accountHolder),
    row("Bank", bank.bank),
    row("Account number", bank.accountNumber),
    row("Branch code", bank.branchCode),
    row("Account type", bank.accountType),
    row("Reference", o.number, true),
    row("Amount", formatMoney(o.totalCents), true),
  ].join("")}</table>`;
  const eftText = `Account holder: ${bank.accountHolder}\nBank: ${bank.bank}\nAccount number: ${bank.accountNumber}\nBranch code: ${bank.branchCode}\nReference: ${o.number}\nAmount: ${formatMoney(o.totalCents)}`;
  const collecting = o.delivery?.method === "pickup";
  // The studio is a private home: the street address goes only to customers who have paid.
  const studioAddress = (o.paymentStatus !== "unpaid" && studio.address) || studio.area;
  const a = o.shippingAddress;
  const where = collecting
    ? [studioAddress, collection.instructions]
    : a
      ? [[a.company, a.line2, a.line1, a.suburb, a.city, a.postalCode].filter(Boolean).join(", ")]
      : [];
  const fulfilment = [
    `${collecting ? "Collection" : "Delivery"}: ${fulfilmentWhen(o) || "we will confirm the date with you"}`,
    ...where,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    order: o,
    vars: {
      firstName: o.firstName,
      lastName: o.lastName,
      orderNumber: o.number,
      orderUrl: orderUrl(o),
      total: formatMoney(o.totalCents),
      deliveryMethod: o.delivery ? DELIVERY_LABELS[o.delivery.method] : "",
      fulfilment,
      fulfilmentWhen: fulfilmentWhen(o),
      tripNote:
        o.delivery?.method === "special_trip"
          ? "Your address is a special trip for us. We will email you a quote for the delivery."
          : "",
      deliveryNote: collecting ? "Thank you for collecting your order." : "Your order has been delivered.",
      note: o.customerNote ? `Note: ${o.customerNote}` : "",
      paymentMethod: o.paymentMethod ? PAYMENT_LABELS[o.paymentMethod] : "",
      eftHours: String(windowSetting.eftHours),
      pickupAddress: studioAddress,
      collectionInstructions: collection.instructions,
      adminUrl: `${env().APP_URL}/admin/orders/${o.id}`,
      orderSummary,
      eftDetails,
    } as Record<string, string>,
    textBlocks: { orderSummary: orderSummaryText, eftDetails: eftText },
  };
}
