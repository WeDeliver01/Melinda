"use client";

import type { OptionChoice } from "@/db/schema/catalog";
import type { CartSelection } from "@/db/schema/commerce";
import { choiceLimit, MAX_FILES, type ProductOptionSet, TEXT_MAX } from "@/server/catalog/selections";
import { cn } from "@/ui/cn";
import { formatMoney } from "@/ui/format";
import { fieldClass } from "./field";
import { PhotoUpload } from "./photo-upload";

/** More choices than this and one-of-many becomes a dropdown. */
const RADIO_MAX = 5;

function extra(c: OptionChoice): string {
  if (!c.amount) return "";
  if (c.pricing === "percent") return ` (+${c.amount}%)`;
  return ` (+${formatMoney(c.amount)}${c.pricing === "each" ? " each" : ""})`;
}

export function OptionSetInput({
  set,
  variantId,
  value,
  onChange,
  error,
}: {
  set: ProductOptionSet;
  variantId: string;
  value: CartSelection;
  onChange: (v: CartSelection) => void;
  error?: string;
}) {
  const id = `opt-${set.id}`;
  const choices = set.choices.filter((c) => c.active);
  const picked = value.choices ?? [];
  const limit = set.type === "multiple" ? choiceLimit(set, variantId) : null;
  const full = limit !== null && picked.length >= limit;
  const describedBy = error ? `${id}-error` : set.help ? `${id}-help` : undefined;
  const group = set.type === "multiple" || (set.type === "single" && choices.length <= RADIO_MAX);
  const label = (
    <>
      {set.label}
      {set.required ? null : <span className="text-muted"> (optional)</span>}
      {limit ? <span className="text-muted">, choose up to {limit}</span> : null}
    </>
  );
  const notes = (
    <>
      {set.help ? (
        <p id={`${id}-help`} className="mt-2 text-[13px] leading-relaxed whitespace-pre-line text-muted">
          {set.help}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="mt-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}
    </>
  );

  if (group) {
    const single = set.type === "single";
    return (
      <fieldset aria-describedby={describedBy} data-option-set={set.id}>
        <legend className="mb-2 text-[14px]">{label}</legend>
        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {choices.map((c) => {
            const on = picked.includes(c.id);
            return (
              <label
                key={c.id}
                className={cn(
                  "flex cursor-pointer items-start gap-3 py-1.5 text-[14px] leading-snug",
                  !on && full && "cursor-not-allowed opacity-40",
                )}
              >
                <input
                  type={single ? "radio" : "checkbox"}
                  name={`ui.${set.id}`}
                  checked={on}
                  disabled={!on && full}
                  onChange={() =>
                    onChange({
                      choices: single ? [c.id] : on ? picked.filter((x) => x !== c.id) : [...picked, c.id],
                    })
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 accent-gold"
                />
                <span>
                  {c.label}
                  <span className="text-muted">{extra(c)}</span>
                </span>
              </label>
            );
          })}
        </div>
        {single && !set.required && picked.length ? (
          <button
            type="button"
            onClick={() => onChange({})}
            className="mt-1 text-[13px] text-muted underline"
          >
            Clear
          </button>
        ) : null}
        {notes}
      </fieldset>
    );
  }

  if (set.type === "upload")
    return (
      <div data-option-set={set.id}>
        <p className="mb-2 text-[14px]">{label}</p>
        <PhotoUpload
          value={value.files ?? []}
          onChange={(files) => onChange({ files })}
          max={MAX_FILES}
          label={set.label}
        />
        {notes}
      </div>
    );

  const shared = {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
  } as const;
  return (
    <div data-option-set={set.id}>
      <label htmlFor={id} className="mb-2 block text-[14px]">
        {label}
      </label>
      {set.type === "single" ? (
        <select
          {...shared}
          value={picked[0] ?? ""}
          onChange={(e) => onChange(e.target.value ? { choices: [e.target.value] } : {})}
          className={fieldClass}
        >
          <option value="">Choose</option>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
              {extra(c)}
            </option>
          ))}
        </select>
      ) : set.type === "textarea" ? (
        <textarea
          {...shared}
          rows={4}
          maxLength={TEXT_MAX.textarea}
          value={value.text ?? ""}
          onChange={(e) => onChange({ text: e.target.value })}
          className={cn(fieldClass, "h-auto py-3")}
        />
      ) : (
        <input
          {...shared}
          maxLength={TEXT_MAX.text}
          value={value.text ?? ""}
          onChange={(e) => onChange({ text: e.target.value })}
          className={fieldClass}
        />
      )}
      {notes}
    </div>
  );
}
