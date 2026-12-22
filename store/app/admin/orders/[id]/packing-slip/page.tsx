import { asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb, schema } from "@/db/client";
import { requireAdmin } from "@/server/auth/admin";
import { formatDay, formatSlot } from "@/server/fulfilment/calendar";
import { DELIVERY_LABELS } from "@/server/orders/context";
import { getSetting } from "@/server/settings/service";
import { LineDetails } from "@/store/line-summary";
import { formatDateTime } from "@/ui/format";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Baking sheet", robots: { index: false } };

export default async function PackingSlip({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, id));
  if (!o) notFound();
  const [lines, profile] = await Promise.all([
    db
      .select()
      .from(schema.orderLines)
      .where(eq(schema.orderLines.orderId, id))
      .orderBy(asc(schema.orderLines.position)),
    getSetting(db, "store.profile"),
  ]);
  const a = o.shippingAddress;
  return (
    <div className="mx-auto max-w-[780px] bg-paper p-10 text-[14px] print:p-0">
      <div className="mb-8 flex items-start justify-between">
        <div>
          <p className="text-[13px] font-semibold tracking-[0.18em] uppercase">{profile.name}</p>
          <div className="mt-2 h-px w-12 bg-gold" />
        </div>
        <PrintButton />
      </div>
      <div className="mb-8 grid grid-cols-2 gap-8">
        <div>
          <p className="text-[12px] text-muted uppercase">Order</p>
          <p className="text-[20px] font-semibold">{o.number}</p>
          {o.fulfilDate ? (
            <p className="mt-1 text-[16px] font-semibold">
              {formatDay(o.fulfilDate)}
              {o.fulfilSlot ? `, ${formatSlot(o.fulfilSlot)}` : ""}
            </p>
          ) : null}
          <p className="text-muted">Ordered {formatDateTime(o.createdAt)}</p>
        </div>
        <div>
          <p className="text-[12px] text-muted uppercase">
            {o.delivery ? DELIVERY_LABELS[o.delivery.method] : "Delivery"}
          </p>
          <p className="font-medium">
            {o.firstName} {o.lastName} · {o.phone}
          </p>
          {o.delivery?.recipient ? (
            <p>
              Received by {o.delivery.recipient.name} · {o.delivery.recipient.phone}
            </p>
          ) : null}
          {a ? (
            <p>
              {a.line1}
              {a.line2 ? `, ${a.line2}` : ""}
              <br />
              {[a.suburb, a.city].filter(Boolean).join(", ")}, {a.province} {a.postalCode}
            </p>
          ) : null}
        </div>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-ink text-left text-[12px] uppercase">
            <th className="py-2">Item</th>
            <th className="py-2">SKU</th>
            <th className="py-2 text-right">Qty</th>
            <th className="w-10 py-2" />
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-b border-line align-top">
              <td className="py-3">
                <p className="font-medium">
                  {l.productTitle}
                  {l.variantTitle ? `, ${l.variantTitle}` : ""}
                </p>
                {/* Every choice the customer made, large enough to read at the counter. */}
                <div className="mt-1 [&>div]:text-[14px] [&_span]:font-medium [&_span]:text-ink">
                  <LineDetails variantTitle="" selections={l.selections} />
                </div>
              </td>
              <td className="py-3 font-mono text-[12px]">{l.sku}</td>
              <td className="py-3 text-right text-[16px] font-semibold">{l.quantity}</td>
              <td className="py-3 text-right">☐</td>
            </tr>
          ))}
        </tbody>
      </table>
      {o.customerNote ? (
        <p className="mt-6 border-l-2 border-gold pl-3">Customer note: {o.customerNote}</p>
      ) : null}
      <p className="mt-10 text-center text-muted">Thank you for ordering from {profile.name}.</p>
    </div>
  );
}
