import { and, asc, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { DELIVERY_LABELS, deliveryCostText, fulfilmentWhen, orderPath } from "@/server/orders/context";
import { getSetting } from "@/server/settings/service";
import { buttonClass } from "@/ui/button";
import { formatDateTime, formatMoney } from "@/ui/format";
import { LineDetails } from "./line-summary";

export const STATUS_TEXT: Record<string, { title: string; body: string }> = {
  pending_payment: { title: "Waiting for payment", body: "Complete your payment to confirm the order." },
  awaiting_eft: {
    title: "Waiting for your EFT",
    body: "Pay using the details below. We start as soon as it reflects.",
  },
  processing: { title: "Confirmed", body: "We are preparing your order." },
  ready_for_pickup: { title: "Ready to collect", body: "Your order is waiting for you." },
  shipped: { title: "On its way", body: "Your order has left our kitchen." },
  delivered: { title: "Delivered", body: "Thank you for your order." },
  collected: { title: "Collected", body: "Thank you for your order." },
  cancelled: { title: "Cancelled", body: "This order was cancelled." },
};

type Order = typeof schema.orders.$inferSelect;

export async function OrderView({
  db,
  order,
  children,
}: {
  db: DbOrTx;
  order: Order;
  children?: React.ReactNode;
}) {
  const [lines, events, bank, studio, collection, trip] = await Promise.all([
    db
      .select()
      .from(schema.orderLines)
      .where(eq(schema.orderLines.orderId, order.id))
      .orderBy(asc(schema.orderLines.position)),
    db
      .select()
      .from(schema.orderEvents)
      .where(and(eq(schema.orderEvents.orderId, order.id), eq(schema.orderEvents.visibleToCustomer, true)))
      .orderBy(asc(schema.orderEvents.createdAt)),
    getSetting(db, "store.eft_bank_details"),
    getSetting(db, "fulfilment.studio"),
    getSetting(db, "fulfilment.collection"),
    order.tripStatus === "quoted"
      ? db
          .select()
          .from(schema.orders)
          .where(and(eq(schema.orders.parentOrderId, order.id), eq(schema.orders.status, "pending_payment")))
      : Promise.resolve([]),
  ]);
  const s = STATUS_TEXT[order.status] ?? { title: order.status, body: "" };
  const collecting = order.delivery?.method === "pickup";
  const paid = order.paymentStatus !== "unpaid";
  const when = fulfilmentWhen(order);
  const tripOrder = trip[0];
  return (
    <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-10">
        <section>
          <p className="text-[13px] font-medium tracking-[0.18em] text-gold-deep uppercase">{s.title}</p>
          <p className="mt-2 text-[16px] text-ink-soft">
            {order.status === "cancelled" && order.cancelReason ? order.cancelReason : s.body}
          </p>
          {children}
        </section>

        {order.status === "awaiting_eft" ? (
          <section className="border border-gold p-6">
            <h2 className="heading-section mb-4">Bank details</h2>
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-[15px]">
              <dt className="text-muted">Account holder</dt>
              <dd>{bank.accountHolder}</dd>
              <dt className="text-muted">Bank</dt>
              <dd>{bank.bank}</dd>
              <dt className="text-muted">Account number</dt>
              <dd className="font-mono">{bank.accountNumber}</dd>
              <dt className="text-muted">Branch code</dt>
              <dd className="font-mono">{bank.branchCode}</dd>
              <dt className="text-muted">Account type</dt>
              <dd>{bank.accountType}</dd>
              <dt className="text-muted">Reference</dt>
              <dd className="font-mono font-semibold">{order.number}</dd>
              <dt className="text-muted">Amount</dt>
              <dd className="font-semibold">{formatMoney(order.totalCents)}</dd>
            </dl>
            {order.expiresAt ? (
              <p className="mt-4 text-[13px] text-muted">
                Please pay before {formatDateTime(order.expiresAt)}, or the order is cancelled and your date
                is released.
              </p>
            ) : null}
          </section>
        ) : null}

        {order.delivery?.method === "special_trip" && order.tripStatus !== "paid" ? (
          <section className="border border-gold p-6 text-[15px]">
            <h2 className="heading-section mb-3">Your delivery</h2>
            {tripOrder ? (
              <>
                <p>Your delivery quote is ready: {formatMoney(tripOrder.totalCents)}.</p>
                <a href={orderPath(tripOrder)} className={buttonClass("brand", "lg", "mt-5")}>
                  View and pay
                </a>
              </>
            ) : order.tripStatus === "declined" ? (
              <p>We cannot make this trip. We have emailed you about what happens next.</p>
            ) : (
              <p>Your address is a special trip for us. We will email you a quote for the delivery.</p>
            )}
          </section>
        ) : null}

        <section>
          <h2 className="heading-section mb-4">Timeline</h2>
          <ol className="space-y-3 border-l border-line pl-5">
            {events.map((e) => (
              <li key={e.id} className="relative text-[14px]">
                <span className="absolute top-1.5 -left-[24.5px] h-2 w-2 rounded-full bg-gold" aria-hidden />
                <p>{e.message}</p>
                <p className="text-[12px] text-muted">{formatDateTime(e.createdAt)}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <aside className="h-fit space-y-5 bg-mist p-6">
        <ul className="space-y-4">
          {lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-3 text-[14px]">
              <div>
                <p>
                  {l.quantity} × {l.productTitle}
                </p>
                <LineDetails variantTitle={l.variantTitle} selections={l.selections} />
              </div>
              <p>{formatMoney(l.lineTotalCents)}</p>
            </li>
          ))}
        </ul>
        <dl className="space-y-2 border-t border-line pt-4 text-[14px]">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd>{formatMoney(order.subtotalCents)}</dd>
          </div>
          {order.discountCents ? (
            <div className="flex justify-between">
              <dt className="text-muted">Discount {order.couponCode}</dt>
              <dd>-{formatMoney(order.discountCents)}</dd>
            </div>
          ) : null}
          {order.delivery ? (
            <div className="flex justify-between">
              <dt className="text-muted">{DELIVERY_LABELS[order.delivery.method]}</dt>
              <dd>{deliveryCostText(order)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-line pt-3 text-[16px] font-medium">
            <dt>Total</dt>
            <dd>{formatMoney(order.totalCents)}</dd>
          </div>
          {order.taxCents ? (
            <p className="text-right text-[12px] text-muted">Includes VAT of {formatMoney(order.taxCents)}</p>
          ) : null}
          {order.refundedCents ? (
            <div className="flex justify-between text-success">
              <dt>Refunded</dt>
              <dd>{formatMoney(order.refundedCents)}</dd>
            </div>
          ) : null}
        </dl>
        {order.delivery ? (
          <div className="space-y-2 border-t border-line pt-4 text-[14px] leading-relaxed">
            <p>
              {collecting ? "Collection" : "Delivery"}
              {when ? `: ${when}` : ""}
            </p>
            {collecting ? (
              <p className="whitespace-pre-line text-ink-soft">
                {paid
                  ? [studio.address || studio.area, collection.instructions].filter(Boolean).join("\n")
                  : `${studio.area}. We email you the street address once your payment is confirmed.`}
              </p>
            ) : order.shippingAddress ? (
              <p className="text-ink-soft">
                {order.delivery.recipient?.name ??
                  `${order.shippingAddress.firstName} ${order.shippingAddress.lastName}`}
                <br />
                {order.shippingAddress.line1}
                {order.shippingAddress.line2 ? `, ${order.shippingAddress.line2}` : ""}
                <br />
                {[order.shippingAddress.suburb, order.shippingAddress.city].filter(Boolean).join(", ")}
                <br />
                {order.shippingAddress.province} {order.shippingAddress.postalCode}
              </p>
            ) : null}
          </div>
        ) : null}
      </aside>
    </div>
  );
}
