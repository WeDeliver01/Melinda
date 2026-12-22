"use client";

import { Minus, Plus } from "lucide-react";

export function Stepper({
  value,
  onChange,
  min,
  max,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  label: string;
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? Math.round(n) : min));
  const button = "flex h-12 w-11 items-center justify-center disabled:opacity-30";
  return (
    <div className="inline-flex h-12 items-center border border-line">
      <button
        type="button"
        className={button}
        onClick={() => onChange(clamp(value - 1))}
        disabled={value <= min}
        aria-label={`Fewer ${label}`}
      >
        <Minus size={15} />
      </button>
      <input
        // Typed numbers are tidied when the shopper leaves the field, so "24" can be typed over "12".
        key={value}
        defaultValue={value}
        onBlur={(e) => onChange(clamp(Number(e.target.value)))}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onChange(clamp(Number(e.currentTarget.value)));
        }}
        inputMode="numeric"
        aria-label={`Number of ${label}`}
        className="h-full w-12 bg-transparent text-center text-[15px] tabular-nums focus:outline-none"
      />
      <button
        type="button"
        className={button}
        onClick={() => onChange(clamp(value + 1))}
        disabled={value >= max}
        aria-label={`More ${label}`}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}
