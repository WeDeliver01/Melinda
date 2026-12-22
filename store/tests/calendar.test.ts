import { describe, expect, it } from "vitest";
import {
  availableDays,
  type CalendarRules,
  dayProblem,
  easterSunday,
  publicHolidays,
  today,
} from "@/server/fulfilment/calendar";
import { deliveryFeeCents, tenthsOfKm } from "@/server/fulfilment/fee";

const rules: CalendarRules = {
  slots: {
    mon: "",
    tue: "12:00-16:00",
    wed: "09:00-11:00, 14:00-16:00",
    thu: "09:00-11:00",
    fri: "09:00-11:00",
    sat: "09:00-10:00",
    sun: "",
  },
  bookAheadDays: 60,
  closedOnPublicHolidays: true,
  blocked: new Set(["2026-12-31"]),
};

describe("calendar", () => {
  it("knows South African public holidays, with Sunday ones moved to Monday", () => {
    expect(easterSunday(2027)).toBe("2027-03-28");
    const h = publicHolidays(2027);
    expect(h.get("2027-03-26")).toBe("Good Friday");
    expect(h.get("2027-03-29")).toBe("Family Day");
    // Human Rights Day 2027 is a Sunday.
    expect(h.get("2027-03-22")).toBe("Human Rights Day (observed)");
    // Christmas 2022 was a Sunday, but its Monday was already the Day of Goodwill.
    expect(publicHolidays(2022).get("2022-12-26")).toBe("Day of Goodwill");
  });

  it("uses the day in South Africa, not in London", () => {
    expect(today(new Date("2026-12-22T22:30:00Z"))).toBe("2026-12-23");
  });

  it("says why a day cannot be chosen", () => {
    const why = (day: string, lead = 5) => dayProblem(day, rules, lead, "2026-12-22");
    expect(why("2026-12-24")).toBe("too_soon");
    expect(why("2026-12-28")).toBe("closed");
    expect(why("2026-12-31")).toBe("blocked");
    expect(why("2027-01-01")).toBe("holiday");
    expect(why("2026-12-30")).toBeNull();
    expect(why("2027-06-01")).toBe("too_far");
    expect(why("2027-02-30")).toBe("invalid");
    expect(availableDays(rules, 5, "2026-12-22").slice(0, 3)).toEqual([
      "2026-12-29",
      "2026-12-30",
      "2027-01-02",
    ]);
    // Notice longer than the booking window still leaves the first possible day.
    expect(availableDays(rules, 90, "2026-12-22").length).toBeLessThanOrEqual(1);
  });
});

describe("delivery fee", () => {
  const p = { ratePerKmCents: 3_000, minimumCents: 0 };
  it("is the road distance to a tenth of a km at the rate, to the nearest rand", () => {
    expect(deliveryFeeCents(tenthsOfKm(8_449), p)).toBe(25_200);
    expect(deliveryFeeCents(tenthsOfKm(8_450), p)).toBe(25_500);
    expect(deliveryFeeCents(tenthsOfKm(1_000), { ratePerKmCents: 1_249, minimumCents: 0 })).toBe(1_200);
    expect(deliveryFeeCents(10, { ...p, minimumCents: 8_000 })).toBe(8_000);
  });
});
