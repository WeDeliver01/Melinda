/**
 * Which days and times an order can be delivered or collected. Pure, and works on plain
 * "YYYY-MM-DD" days in South African time, so there is no time zone to get wrong.
 */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** Slots per weekday as the owner types them: "09:00-11:00, 14:00-16:00". Empty means closed. */
export type WeekSlots = Record<Weekday, string>;

export const SLOT = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;

export function parseSlots(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.replace(/\s/g, ""))
    .filter(Boolean);
}

const at = (day: string) => new Date(`${day}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const d = at(day);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((at(to).getTime() - at(from).getTime()) / 86_400_000);
}

export function weekdayOf(day: string): Weekday {
  return WEEKDAYS[(at(day).getUTCDay() + 6) % 7]!;
}

export function isDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(at(day).getTime()) && ymd(at(day)) === day;
}

/** Today in South Africa. */
export function today(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(now);
}

/** Gregorian Easter Sunday (anonymous Gregorian algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const FIXED_HOLIDAYS: Record<string, string> = {
  "01-01": "New Year's Day",
  "03-21": "Human Rights Day",
  "04-27": "Freedom Day",
  "05-01": "Workers' Day",
  "06-16": "Youth Day",
  "08-09": "National Women's Day",
  "09-24": "Heritage Day",
  "12-16": "Day of Reconciliation",
  "12-25": "Christmas Day",
  "12-26": "Day of Goodwill",
};

const holidayCache = new Map<number, Map<string, string>>();

/** South African public holidays. One that falls on a Sunday moves to the Monday (Act 36 of 1994). */
export function publicHolidays(year: number): Map<string, string> {
  const known = holidayCache.get(year);
  if (known) return known;
  const out = new Map<string, string>();
  for (const [md, name] of Object.entries(FIXED_HOLIDAYS)) {
    const day = `${year}-${md}`;
    out.set(day, name);
    if (weekdayOf(day) === "sun") {
      const monday = addDays(day, 1);
      if (!out.has(monday)) out.set(monday, `${name} (observed)`);
    }
  }
  const easter = easterSunday(year);
  out.set(addDays(easter, -2), "Good Friday");
  out.set(addDays(easter, 1), "Family Day");
  holidayCache.set(year, out);
  return out;
}

export interface CalendarRules {
  slots: WeekSlots;
  bookAheadDays: number;
  closedOnPublicHolidays: boolean;
  /** Days closed or full, whatever the reason. */
  blocked: ReadonlySet<string>;
}

export type DayProblem = "invalid" | "too_soon" | "too_far" | "closed" | "holiday" | "blocked";

/** Why this day cannot be chosen, or null when it can. */
export function dayProblem(
  day: string,
  rules: CalendarRules,
  leadDays: number,
  todayYmd: string,
): DayProblem | null {
  if (!isDay(day)) return "invalid";
  const ahead = daysBetween(todayYmd, day);
  if (ahead < leadDays) return "too_soon";
  if (ahead > Math.max(rules.bookAheadDays, leadDays)) return "too_far";
  if (!parseSlots(rules.slots[weekdayOf(day)]).length) return "closed";
  if (rules.closedOnPublicHolidays && publicHolidays(Number(day.slice(0, 4))).has(day)) return "holiday";
  return rules.blocked.has(day) ? "blocked" : null;
}

export const DAY_PROBLEM_TEXT: Record<DayProblem, string> = {
  invalid: "Choose a date.",
  too_soon: "That date is too soon. We need more time to bake your order.",
  too_far: "We do not take orders that far ahead yet.",
  closed: "We are closed on that day.",
  holiday: "We are closed on public holidays.",
  blocked: "That date is fully booked. Please choose another.",
};

/** Every day that can be chosen, soonest first. */
export function availableDays(rules: CalendarRules, leadDays: number, todayYmd: string): string[] {
  const out: string[] = [];
  const last = Math.max(rules.bookAheadDays, leadDays);
  for (let i = leadDays; i <= last; i++) {
    const day = addDays(todayYmd, i);
    if (dayProblem(day, rules, leadDays, todayYmd) === null) out.push(day);
  }
  return out;
}

const longDay = new Intl.DateTimeFormat("en-ZA", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "Saturday, 9 January 2027" */
export function formatDay(day: string | null | undefined): string {
  return day && isDay(day) ? longDay.format(at(day)) : "";
}

/** "09:00-11:00" as "09:00 to 11:00". */
export const formatSlot = (slot: string) => slot.replace("-", " to ");
