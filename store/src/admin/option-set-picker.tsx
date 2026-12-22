"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import type { OptionSetType } from "@/db/schema/catalog";
import { Input, Select } from "@/ui/form";

interface SetInfo {
  id: string;
  name: string;
  type: OptionSetType;
  summary: string;
}
interface Link {
  optionSetId: string;
  required: boolean;
  limits: Record<string, number>;
}

/** Which option sets a product offers, in what order, and how many choices each size allows. */
export function OptionSetPicker({
  sets,
  variants,
  initial,
}: {
  sets: SetInfo[];
  variants: { id: string; title: string }[];
  initial: Link[];
}) {
  const [links, setLinks] = useState(initial);
  const change = (i: number, next: Partial<Link>) =>
    setLinks(links.map((l, n) => (n === i ? { ...l, ...next } : l)));
  const move = (i: number, by: number) => {
    const next = [...links];
    const [row] = next.splice(i, 1);
    next.splice(i + by, 0, row!);
    setLinks(next);
  };
  const limitKeys = variants.length > 1 ? variants : [{ id: "*", title: "" }];
  const setLimit = (i: number, key: string, raw: string) => {
    const limits = { ...links[i]!.limits };
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0) limits[key] = n;
    else delete limits[key];
    change(i, { limits });
  };
  const unused = sets.filter((s) => !links.some((l) => l.optionSetId === s.id));
  const iconButton = "rounded-full p-1.5 text-muted hover:bg-mist hover:text-ink disabled:opacity-30";

  return (
    <div className="space-y-4">
      <input type="hidden" name="links" value={JSON.stringify(links)} />
      {links.length ? (
        <ol className="divide-y divide-line rounded-[var(--radius-md)] border border-line">
          {links.map((l, i) => {
            const set = sets.find((s) => s.id === l.optionSetId);
            if (!set) return null;
            return (
              <li key={l.optionSetId} className="space-y-3 px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <a
                      href={`/admin/options/${set.id}`}
                      className="text-[15px] font-medium text-ink underline-offset-4 hover:underline"
                    >
                      {set.name}
                    </a>
                    <p className="text-[13px] text-muted">{set.summary}</p>
                  </div>
                  <label className="flex items-center gap-2 text-[13px]">
                    <input
                      type="checkbox"
                      checked={l.required}
                      onChange={(e) => change(i, { required: e.target.checked })}
                      className="accent-ink"
                    />
                    Required
                  </label>
                  <div className="flex">
                    <button
                      type="button"
                      className={iconButton}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                      aria-label={`Move ${set.name} up`}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      type="button"
                      className={iconButton}
                      disabled={i === links.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label={`Move ${set.name} down`}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      type="button"
                      className={iconButton}
                      onClick={() => setLinks(links.filter((_, n) => n !== i))}
                      aria-label={`Remove ${set.name}`}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
                {set.type === "multiple" ? (
                  <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted">
                    Most choices (blank for no limit):
                    {limitKeys.map((v) => (
                      <label key={v.id} className="flex items-center gap-2">
                        {v.title}
                        <Input
                          defaultValue={l.limits[v.id] ?? l.limits["*"] ?? ""}
                          onChange={(e) => setLimit(i, v.id, e.target.value)}
                          inputMode="numeric"
                          className="h-8 w-14"
                          aria-label={`Most choices ${v.title}`}
                        />
                      </label>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm text-muted">This product has no choices yet.</p>
      )}
      {unused.length ? (
        <Select
          value=""
          aria-label="Add an option set"
          onChange={(e) => {
            if (e.target.value)
              setLinks([...links, { optionSetId: e.target.value, required: false, limits: {} }]);
          }}
        >
          <option value="">Add an option set...</option>
          {unused.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.summary})
            </option>
          ))}
        </Select>
      ) : null}
    </div>
  );
}
