"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import type { ChoicePricing, OptionSetType } from "@/db/schema/catalog";
import { Button } from "@/ui/button";
import { Field, Input, Select, Textarea } from "@/ui/form";
import { CHOICE_PRICING_LABELS, OPTION_SET_TYPE_LABELS } from "./labels";

interface Choice {
  id: string;
  label: string;
  pricing: ChoicePricing;
  amount: string;
  active: boolean;
}
type Row = Choice & { key: string };

export function OptionSetFields(props: {
  name: string;
  label: string;
  help: string;
  type: OptionSetType;
  choices: Choice[];
}) {
  const [type, setType] = useState(props.type);
  const [next, setNext] = useState(1);
  const [rows, setRows] = useState<Row[]>(props.choices.map((c) => ({ ...c, key: c.id })));
  const picks = type === "single" || type === "multiple";
  const change = (i: number, v: Partial<Choice>) =>
    setRows(rows.map((r, n) => (n === i ? { ...r, ...v } : r)));
  const move = (i: number, by: number) => {
    const list = [...rows];
    const [row] = list.splice(i, 1);
    list.splice(i + by, 0, row!);
    setRows(list);
  };
  const add = () => {
    setRows([...rows, { key: `new${next}`, id: "", label: "", pricing: "once", amount: "", active: true }]);
    setNext(next + 1);
  };
  const iconButton = "rounded-full p-1.5 text-muted hover:bg-mist hover:text-ink disabled:opacity-30";

  return (
    <>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field label="Name (only you see this)" htmlFor="name">
          <Input id="name" name="name" defaultValue={props.name} placeholder="Cake flavours" required />
        </Field>
        <Field label="What the customer reads" htmlFor="label">
          <Input id="label" name="label" defaultValue={props.label} placeholder="Flavour" required />
        </Field>
        <Field label="Kind" htmlFor="type">
          <Select
            id="type"
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value as OptionSetType)}
          >
            {Object.entries(OPTION_SET_TYPE_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Help text" htmlFor="help" help="Shown under the question.">
          <Textarea id="help" name="help" defaultValue={props.help} rows={2} />
        </Field>
      </div>
      <input
        type="hidden"
        name="choices"
        value={JSON.stringify(picks ? rows.map(({ key: _key, ...r }) => r) : [])}
      />
      {picks ? (
        <fieldset className="space-y-2 border-t border-line pt-5">
          <legend className="text-[13px] font-medium text-ink-soft">Choices</legend>
          {rows.map((r, i) => (
            <div key={r.key} className="flex flex-wrap items-center gap-2">
              <Input
                value={r.label}
                onChange={(e) => change(i, { label: e.target.value })}
                placeholder="Lemon and blueberry"
                aria-label={`Choice ${i + 1}`}
                className="min-w-48 flex-1"
              />
              <Input
                value={r.amount}
                onChange={(e) => change(i, { amount: e.target.value })}
                inputMode="decimal"
                placeholder="No extra"
                aria-label={`Extra for choice ${i + 1}`}
                className="w-28"
              />
              <Select
                value={r.pricing}
                onChange={(e) => change(i, { pricing: e.target.value as ChoicePricing })}
                aria-label={`How the extra for choice ${i + 1} is charged`}
                className="w-52"
              >
                {Object.entries(CHOICE_PRICING_LABELS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
              <label className="flex items-center gap-1.5 text-[13px]">
                <input
                  type="checkbox"
                  checked={r.active}
                  onChange={(e) => change(i, { active: e.target.checked })}
                  className="accent-ink"
                />
                Offered
              </label>
              <button
                type="button"
                className={iconButton}
                disabled={i === 0}
                onClick={() => move(i, -1)}
                aria-label={`Move choice ${i + 1} up`}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                className={iconButton}
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
                aria-label={`Move choice ${i + 1} down`}
              >
                <ArrowDown size={16} />
              </button>
              <button
                type="button"
                className={iconButton}
                onClick={() => setRows(rows.filter((_, n) => n !== i))}
                aria-label={`Remove choice ${i + 1}`}
              >
                <X size={16} />
              </button>
            </div>
          ))}
          <Button variant="secondary" size="sm" onClick={add}>
            Add a choice
          </Button>
        </fieldset>
      ) : null}
    </>
  );
}
