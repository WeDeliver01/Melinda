import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { getDb } from "@/db/client";
import {
  addDays,
  formatDay,
  formatSlot,
  isDay,
  parseSlots,
  publicHolidays,
  today,
  WEEKDAYS,
  type WeekSlots,
  weekdayOf,
} from "@/server/fulfilment/calendar";
import { calendarBetween } from "@/server/fulfilment/schedule";
import { getSetting } from "@/server/settings/service";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { Field, Input } from "@/ui/form";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import { blockDatesAction, unblockDateAction } from "./actions";

export const metadata: Metadata = { title: "Calendar" };

const monthName = new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });

function shiftMonth(month: string, by: number): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}

type Props = { searchParams: Promise<{ month?: string; day?: string }> };

export default async function CalendarPage({ searchParams }: Props) {
  const sp = await searchParams;
  const now = today();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month! : now.slice(0, 7);
  const first = `${month}-01`;
  const start = addDays(first, -WEEKDAYS.indexOf(weekdayOf(first)));
  const weeks = Math.ceil((WEEKDAYS.indexOf(weekdayOf(first)) + daysIn(month)) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const db = getDb();
  const [{ orders, blocked }, deliverySlots, collectionSlots, rules] = await Promise.all([
    calendarBetween(db, days[0]!, days.at(-1)!),
    getSetting(db, "fulfilment.delivery_slots"),
    getSetting(db, "fulfilment.collection_slots"),
    getSetting(db, "fulfilment.calendar"),
  ]);
  const paid = orders.filter((o) => o.paymentStatus !== "unpaid");
  const selected = sp.day && isDay(sp.day) ? sp.day : null;
  const selectedOrders = orders.filter((o) => o.fulfilDate === selected);
  const closedWhy = (day: string): string | null => {
    const block = blocked.find((b) => b.day === day);
    if (block) return block.reason || "Blocked";
    const holiday = publicHolidays(Number(day.slice(0, 4))).get(day);
    if (rules.closedOnPublicHolidays && holiday) return holiday;
    const w = weekdayOf(day);
    const open = [deliverySlots, collectionSlots].some((s) => parseSlots((s as WeekSlots)[w]).length);
    return open ? null : "Closed";
  };

  return (
    <>
      <PageHeader
        title="Calendar"
        description="What is due on each day, and the days customers cannot choose."
        action={
          <div className="flex items-center gap-2">
            <Link className={buttonClass("secondary", "sm")} href={`?month=${shiftMonth(month, -1)}`}>
              Previous
            </Link>
            <Link className={buttonClass("secondary", "sm")} href="/admin/calendar">
              Today
            </Link>
            <Link className={buttonClass("secondary", "sm")} href={`?month=${shiftMonth(month, 1)}`}>
              Next
            </Link>
          </div>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader title={monthName.format(new Date(`${first}T00:00:00Z`))} />
          <div className="overflow-x-auto">
            <div className="grid min-w-[640px] grid-cols-7">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                <p key={d} className="border-b border-line px-3 py-2 text-[12px] font-medium text-muted">
                  {d}
                </p>
              ))}
              {days.map((day) => {
                const due = paid.filter((o) => o.fulfilDate === day).length;
                const waiting = orders.filter((o) => o.fulfilDate === day).length - due;
                const why = closedWhy(day);
                return (
                  <Link
                    key={day}
                    href={`?month=${month}&day=${day}`}
                    className={cn(
                      "flex min-h-24 flex-col gap-1 border-r border-b border-line p-2 text-left text-[13px] hover:bg-mist",
                      !day.startsWith(month) && "opacity-40",
                      why && "bg-mist/70 text-muted",
                      selected === day && "ring-2 ring-gold ring-inset",
                    )}
                  >
                    <span className={cn("font-medium", day === now && "text-gold-deep underline")}>
                      {Number(day.slice(8))}
                    </span>
                    {due ? (
                      <Badge tone="success">
                        {due} {due === 1 ? "order" : "orders"}
                      </Badge>
                    ) : null}
                    {waiting ? <Badge tone="warning">{waiting} unpaid</Badge> : null}
                    {why ? <span className="text-[12px] leading-tight">{why}</span> : null}
                  </Link>
                );
              })}
            </div>
          </div>
        </Card>
        <div className="space-y-6">
          {selected ? (
            <Card>
              <CardHeader title={formatDay(selected)} />
              <div className="space-y-4 px-6 py-5">
                {selectedOrders.length ? (
                  <ul className="space-y-3">
                    {selectedOrders.map((o) => (
                      <li key={o.id} className="text-sm">
                        <Link
                          href={`/admin/orders/${o.id}`}
                          className="font-medium underline underline-offset-4"
                        >
                          {o.number}
                        </Link>{" "}
                        {o.firstName} {o.lastName}
                        <span className="block text-muted">
                          {formatSlot(o.fulfilSlot)},{" "}
                          {o.delivery?.method === "pickup"
                            ? "collection"
                            : `delivery${o.shippingAddress ? ` to ${o.shippingAddress.suburb || o.shippingAddress.city}` : ""}`}
                          {o.paymentStatus === "unpaid" ? ", not paid" : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">Nothing due.</p>
                )}
                {blocked.some((b) => b.day === selected) ? (
                  <ActionForm
                    action={unblockDateAction.bind(null, selected)}
                    submitLabel="Open this day"
                    variant="secondary"
                  />
                ) : null}
              </div>
            </Card>
          ) : null}
          <Card>
            <CardHeader
              title="Block days off"
              description="For leave, or when you are fully booked. Existing orders are not changed."
            />
            <div className="px-6 py-5">
              <ActionForm key={selected} action={blockDatesAction} submitLabel="Block">
                <Field label="First day" htmlFor="from">
                  <Input id="from" name="from" type="date" defaultValue={selected ?? ""} required />
                </Field>
                <Field label="Last day" htmlFor="to" help="Leave blank for one day.">
                  <Input id="to" name="to" type="date" />
                </Field>
                <Field label="Reason (only you see this)" htmlFor="reason">
                  <Input id="reason" name="reason" maxLength={120} placeholder="Fully booked" />
                </Field>
              </ActionForm>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function daysIn(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}
