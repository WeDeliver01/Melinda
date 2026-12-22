"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { addDays, formatDay, WEEKDAYS, weekdayOf } from "@/server/fulfilment/calendar";
import { cn } from "@/ui/cn";

const monthName = new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" });

/** A month at a time, with only the days the bakery can bake for. */
export function DatePicker({
  days,
  value,
  onChange,
}: {
  days: string[];
  value: string;
  onChange: (day: string) => void;
}) {
  const open = useMemo(() => new Set(days), [days]);
  const months = useMemo(() => [...new Set(days.map((d) => d.slice(0, 7)))], [days]);
  const [shown, setShown] = useState(value.slice(0, 7));
  const at = Math.max(0, months.indexOf(shown));
  const month = months[at];
  if (!month) return <p className="text-[14px] text-danger">There are no open days at the moment.</p>;
  const first = `${month}-01`;
  const blanks = WEEKDAYS.indexOf(weekdayOf(first));
  const cells: string[] = [];
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) cells.push(d);
  const arrow = "flex h-10 w-10 items-center justify-center hover:text-gold-deep disabled:opacity-25";
  return (
    <div className="border border-line p-3 sm:p-4">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          className={arrow}
          disabled={at === 0}
          onClick={() => setShown(months[at - 1]!)}
          aria-label="Earlier month"
        >
          <ChevronLeft size={18} />
        </button>
        <p className="text-[15px]" aria-live="polite">
          {monthName.format(new Date(`${first}T00:00:00Z`))}
        </p>
        <button
          type="button"
          className={arrow}
          disabled={at === months.length - 1}
          onClick={() => setShown(months[at + 1]!)}
          aria-label="Later month"
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[14px]">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
          <span key={d} className="py-1 text-[12px] text-muted" aria-hidden>
            {d}
          </span>
        ))}
        {cells.map((d, i) => (
          <button
            key={d}
            type="button"
            style={i === 0 ? { gridColumnStart: blanks + 1 } : undefined}
            disabled={!open.has(d)}
            aria-pressed={value === d}
            aria-label={formatDay(d)}
            onClick={() => onChange(d)}
            className={cn(
              "h-10 transition",
              value === d
                ? "bg-gold text-paper"
                : open.has(d)
                  ? "bg-mist hover:bg-gold/25"
                  : "text-muted/40 line-through",
            )}
          >
            {Number(d.slice(8))}
          </button>
        ))}
      </div>
    </div>
  );
}
