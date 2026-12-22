import { and, eq, gte, inArray, isNotNull, ne, notInArray, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { DeliveryMethod } from "@/db/schema/commerce";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";
import { getSetting } from "@/server/settings/service";
import {
  addDays,
  availableDays,
  type CalendarRules,
  DAY_PROBLEM_TEXT,
  dayProblem,
  isDay,
  parseSlots,
  today,
  type WeekSlots,
  weekdayOf,
} from "./calendar";

const T = schema;

export interface LineNotice {
  leadTimeDays: number | null;
}

/** The notice a bag needs: that of its slowest item. */
export function leadDaysFor(lines: LineNotice[], defaultDays: number): number {
  return lines.reduce(
    (max, l) => Math.max(max, l.leadTimeDays ?? defaultDays),
    lines.length ? 0 : defaultDays,
  );
}

/** Days that already hold as many orders as the bakery takes. */
async function fullDays(db: DbOrTx, max: number, from: string, day?: string): Promise<string[]> {
  if (max <= 0) return [];
  const rows = await db
    .select({ day: T.orders.fulfilDate })
    .from(T.orders)
    .where(
      and(
        isNotNull(T.orders.fulfilDate),
        day ? eq(T.orders.fulfilDate, day) : gte(T.orders.fulfilDate, from),
        notInArray(T.orders.status, ["cancelled"]),
        ne(T.orders.source, "trip"),
      ),
    )
    .groupBy(T.orders.fulfilDate)
    .having(sql`count(*) >= ${max}`);
  return rows.map((r) => r.day!);
}

async function rulesFor(db: DbOrTx, method: DeliveryMethod, from: string, day?: string) {
  const [calendar, delivery, collection, blocked] = await Promise.all([
    getSetting(db, "fulfilment.calendar"),
    getSetting(db, "fulfilment.delivery_slots"),
    getSetting(db, "fulfilment.collection_slots"),
    db.select({ day: T.blockedDates.day }).from(T.blockedDates).where(gte(T.blockedDates.day, from)),
  ]);
  const full = await fullDays(db, calendar.maxOrdersPerDay, from, day);
  const rules: CalendarRules = {
    slots: (method === "pickup" ? collection : delivery) as WeekSlots,
    bookAheadDays: calendar.bookAheadDays,
    closedOnPublicHolidays: calendar.closedOnPublicHolidays,
    blocked: new Set([...blocked.map((b) => b.day), ...full]),
  };
  return { rules, calendar };
}

export interface Schedule {
  days: string[];
  /** Slots by weekday, only for days that are open. */
  slots: Record<string, string[]>;
}

/** The days and times a customer can choose for this bag. */
export async function scheduleFor(
  db: DbOrTx,
  method: DeliveryMethod,
  lines: LineNotice[],
  now = new Date(),
): Promise<Schedule & { leadDays: number }> {
  const from = today(now);
  const { rules, calendar } = await rulesFor(db, method, from);
  const leadDays = leadDaysFor(lines, calendar.defaultLeadDays);
  return {
    leadDays,
    days: availableDays(rules, leadDays, from),
    slots: Object.fromEntries(Object.entries(rules.slots).map(([d, s]) => [d, parseSlots(s)])),
  };
}

/**
 * Check a chosen day and time when the order is placed. Orders for one day are taken one at a time
 * when a daily limit is set, so the last place cannot be sold twice. Call inside the transaction.
 */
export async function claimDay(
  db: DbOrTx,
  method: DeliveryMethod,
  lines: LineNotice[],
  day: string,
  slot: string,
  now = new Date(),
): Promise<void> {
  if (!isDay(day)) throw new UserError("Choose a date.", { fulfilDate: DAY_PROBLEM_TEXT.invalid });
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`fulfil:${day}`}))`);
  const from = today(now);
  const { rules, calendar } = await rulesFor(db, method, from, day);
  const problem = dayProblem(day, rules, leadDaysFor(lines, calendar.defaultLeadDays), from);
  if (problem) throw new UserError(DAY_PROBLEM_TEXT[problem], { fulfilDate: DAY_PROBLEM_TEXT[problem] });
  if (!parseSlots(rules.slots[weekdayOf(day)]).includes(slot))
    throw new UserError("Choose a time.", { fulfilSlot: "Choose a time" });
}

// Admin

export async function blockDates(
  db: DbOrTx,
  actor: Actor,
  from: string,
  to: string,
  reason: string,
): Promise<number> {
  if (!isDay(from) || !isDay(to)) throw new UserError("Choose the first and last day.");
  if (to < from) throw new UserError("The last day is before the first day.");
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    days.push(d);
    if (days.length > 120) throw new UserError("Block up to 120 days at a time.");
  }
  const text = reason.trim().slice(0, 120);
  await db
    .insert(T.blockedDates)
    .values(days.map((day) => ({ day, reason: text })))
    .onConflictDoUpdate({ target: T.blockedDates.day, set: { reason: text } });
  await audit(db, actor, {
    action: "calendar.blocked",
    entityType: "calendar",
    entityId: from,
    after: { from, to, reason: text },
  });
  return days.length;
}

export async function unblockDates(db: DbOrTx, actor: Actor, days: string[]): Promise<void> {
  const valid = days.filter(isDay);
  if (!valid.length) return;
  await db.delete(T.blockedDates).where(inArray(T.blockedDates.day, valid));
  await audit(db, actor, {
    action: "calendar.unblocked",
    entityType: "calendar",
    entityId: valid[0]!,
    after: { days: valid },
  });
}

/** Orders and blocked days between two dates, for the admin calendar. */
export async function calendarBetween(db: DbOrTx, from: string, to: string) {
  const [orders, blocked] = await Promise.all([
    db
      .select()
      .from(T.orders)
      .where(
        and(
          gte(T.orders.fulfilDate, from),
          sql`${T.orders.fulfilDate} <= ${to}`,
          notInArray(T.orders.status, ["cancelled"]),
        ),
      )
      .orderBy(T.orders.fulfilDate, T.orders.fulfilSlot, T.orders.number),
    db
      .select()
      .from(T.blockedDates)
      .where(and(gte(T.blockedDates.day, from), sql`${T.blockedDates.day} <= ${to}`)),
  ]);
  return { orders, blocked };
}
