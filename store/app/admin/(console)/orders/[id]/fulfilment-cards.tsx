import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { TRIP_LABELS } from "@/admin/labels";
import { OrderStatusBadge } from "@/admin/order-status";
import type { schema } from "@/db/client";
import { Field, Input, Textarea } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader } from "@/ui/surface";
import { declineTripAction, quoteTripAction, setStatusAction } from "../actions";

type Order = typeof schema.orders.$inferSelect;

/** The next step for a paid order: ready, out for delivery, handed over. */
export function FulfilmentCard({ order: o }: { order: Order }) {
  const collect = o.delivery?.method === "pickup";
  const steps: { status: string; label: string; help: string; main?: boolean }[] = [];
  if (o.status === "processing" && o.delivery) {
    if (collect)
      steps.push({
        status: "ready_for_pickup",
        label: "Ready to collect",
        help: "Emails the customer that the order is ready, with the address.",
        main: true,
      });
    else
      steps.push(
        {
          status: "shipped",
          label: "Out for delivery",
          help: "Tells the customer that the order is on its way.",
          main: true,
        },
        { status: "delivered", label: "Delivered", help: "Use this if you did not mark it on its way." },
      );
  }
  if (o.status === "ready_for_pickup")
    steps.push(
      { status: "collected", label: "Collected", help: "The customer has it.", main: true },
      { status: "processing", label: "Back to baking", help: "Marked ready by mistake." },
    );
  if (o.status === "shipped")
    steps.push({ status: "delivered", label: "Delivered", help: "The customer has it.", main: true });
  if (!steps.length) return null;
  return (
    <Card>
      <CardHeader title="Next step" />
      <div className="grid grid-cols-1 gap-6 px-6 py-6 sm:grid-cols-2">
        {steps.map((s) => (
          <div key={s.status} className="space-y-2">
            <ActionForm
              action={setStatusAction.bind(null, o.id, s.status)}
              submitLabel={s.label}
              variant={s.main ? "gold" : "secondary"}
            />
            <p className="text-[13px] text-muted">{s.help}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** An address outside the delivery area: price the drive, or say no. */
export function TripCard({ order: o, trips }: { order: Order; trips: Order[] }) {
  if (o.delivery?.method !== "special_trip") return null;
  const paid = o.paymentStatus !== "unpaid";
  const canQuote = o.status !== "cancelled" && paid && o.tripStatus !== "paid" && o.tripStatus !== "quoted";
  return (
    <Card className={o.tripStatus === "requested" ? "border-gold" : undefined}>
      <CardHeader
        title="Special trip"
        description={
          paid
            ? "This address is outside the delivery area, or could not be measured. The order itself is paid. Price the drive and the customer gets a link to pay for it."
            : "Once the customer has paid for the order, you can price the drive here."
        }
        action={
          TRIP_LABELS[o.tripStatus] ? <Badge tone="gold">{TRIP_LABELS[o.tripStatus]}</Badge> : undefined
        }
      />
      {trips.length ? (
        <ul className="divide-y divide-line border-b border-line text-sm">
          {trips.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3">
              <span>
                <Link href={`/admin/orders/${t.id}`} className="font-medium underline">
                  {t.number}
                </Link>{" "}
                · {formatMoney(t.totalCents)} · {formatDateTime(t.createdAt)}
              </span>
              <OrderStatusBadge status={t.status} />
            </li>
          ))}
        </ul>
      ) : null}
      {canQuote ? (
        <div className="grid grid-cols-1 gap-8 px-6 py-6 lg:grid-cols-2">
          <ActionForm
            action={quoteTripAction.bind(null, o.id)}
            submitLabel="Send trip quote"
            variant="gold"
            confirm="Email the customer a link to pay for this trip?"
          >
            <Field label="Fee for the trip (R)" htmlFor="trip-fee">
              <Input id="trip-fee" name="fee" inputMode="decimal" className="max-w-40" />
            </Field>
            <Field label="Message (optional)" htmlFor="trip-message">
              <Textarea id="trip-message" name="message" rows={2} />
            </Field>
          </ActionForm>
          {o.tripStatus === "requested" ? (
            <ActionForm
              action={declineTripAction.bind(null, o.id)}
              submitLabel="We cannot make the trip"
              variant="secondary"
              confirm="Tell the customer you cannot make the trip?"
            >
              <Field
                label="What happens next"
                htmlFor="decline-message"
                help="Sent to the customer. Offer collection or a refund."
              >
                <Textarea id="decline-message" name="message" rows={3} />
              </Field>
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
