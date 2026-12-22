"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/ui/cn";
import { pickAddressAction, suggestAddressAction } from "./checkout-actions";

type Found = NonNullable<Awaited<ReturnType<typeof pickAddressAction>>>;
type Suggestion = Awaited<ReturnType<typeof suggestAddressAction>>[number];

/** The street address field, with suggestions when address search is set up. It works without them too. */
export function AddressSearch({
  value,
  onType,
  onPick,
  error,
  inputClass,
}: {
  value: string;
  onType: (text: string) => void;
  onPick: (address: Found) => void;
  error?: string;
  inputClass: string;
}) {
  const id = useId();
  const session = useRef("");
  const [list, setList] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (typed.trim().length < 4) {
      setList([]);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      session.current ||= crypto.randomUUID();
      const found = await suggestAddressAction(typed, session.current).catch(() => []);
      if (live) {
        setList(found);
        setActive(-1);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [typed]);

  const pick = async (s: Suggestion) => {
    setList([]);
    setTyped("");
    onType(s.text.split(",")[0] ?? s.text);
    const found = await pickAddressAction(s.placeId, session.current).catch(() => null);
    session.current = "";
    if (found) onPick(found);
  };

  return (
    <div className="relative sm:col-span-2">
      <label htmlFor={id} className="mb-1.5 block text-[13px] text-ink-soft">
        Street address
      </label>
      <input
        id={id}
        name="address.line1"
        autoComplete={list.length ? "off" : "address-line1"}
        role="combobox"
        aria-expanded={list.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        placeholder="Start typing your address"
        className={inputClass}
        value={value}
        onChange={(e) => {
          onType(e.target.value);
          setTyped(e.target.value);
        }}
        onKeyDown={(e) => {
          if (!list.length) return;
          if (e.key === "ArrowDown") setActive((active + 1) % list.length);
          else if (e.key === "ArrowUp") setActive((active - 1 + list.length) % list.length);
          else if (e.key === "Enter" && active >= 0) pick(list[active]!);
          else if (e.key === "Escape") setList([]);
          else return;
          e.preventDefault();
        }}
        onBlur={() => setTimeout(() => setList([]), 150)}
      />
      {/* biome-ignore lint/a11y/useFocusableInteractive: focus stays in the input, per the combobox pattern */}
      <ul
        id={`${id}-list`}
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: combobox listbox
        role="listbox"
        aria-label="Address suggestions"
        className={cn(
          "absolute inset-x-0 top-full z-20 border border-line bg-paper shadow-lg",
          !list.length && "hidden",
        )}
      >
        {list.map((s, i) => (
          // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: keys are handled on the input
          <li
            key={s.placeId}
            id={`${id}-${i}`}
            // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: combobox option
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(s);
            }}
            className={cn("cursor-pointer px-3.5 py-3 text-[14px] hover:bg-mist", i === active && "bg-mist")}
          >
            {s.text}
          </li>
        ))}
      </ul>
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : null}
    </div>
  );
}
