import type { CartSelections, OrderSelection } from "@/db/schema/commerce";
import type { OptionChoice, OptionSetType } from "@/db/schema/catalog";

/**
 * What a customer may choose on a product, checked and priced. Pure and shared: the product page
 * uses it to show a running price, and the server uses it to decide what is actually charged.
 */
export interface ProductOptionSet {
  id: string;
  label: string;
  help: string;
  type: OptionSetType;
  required: boolean;
  choices: OptionChoice[];
  /** Most choices for `multiple`, by variant id, "*" for the rest. */
  limits: Record<string, number>;
}

export const MAX_FILES = 5;
export const TEXT_MAX = { text: 120, textarea: 1_000 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function choiceLimit(set: Pick<ProductOptionSet, "limits">, variantId: string): number | null {
  return set.limits[variantId] ?? set.limits["*"] ?? null;
}

/** What one choice adds: to each unit, or once for the line. */
export function choiceAmount(c: OptionChoice, variantPriceCents: number): { each: number; once: number } {
  if (c.pricing === "once") return { each: 0, once: c.amount };
  if (c.pricing === "each") return { each: c.amount, once: 0 };
  return { each: Math.round((variantPriceCents * c.amount) / 100), once: 0 };
}

export interface ResolvedSelections {
  /** Only what this product offers, tidied and in a stable order, so equal choices compare equal. */
  clean: CartSelections;
  eachCents: number;
  onceCents: number;
  display: OrderSelection[];
  /** By option set id. Empty when the selection is complete and valid. */
  problems: Record<string, string>;
}

export function resolveSelections(
  sets: ProductOptionSet[],
  raw: CartSelections,
  ctx: { variantId: string; variantPriceCents: number; quantity: number },
): ResolvedSelections {
  const out: ResolvedSelections = { clean: {}, eachCents: 0, onceCents: 0, display: [], problems: {} };
  for (const set of sets) {
    const given = raw[set.id] ?? {};
    const missing = () => {
      if (set.required) out.problems[set.id] = `${set.label}: please ${verb(set.type)}.`;
    };
    if (set.type === "single" || set.type === "multiple") {
      const active = set.choices.filter((c) => c.active);
      const wanted = [...new Set(given.choices ?? [])];
      const picked = active.filter((c) => wanted.includes(c.id));
      if (picked.length < wanted.length)
        out.problems[set.id] = `${set.label}: a choice is no longer offered. Please choose again.`;
      const max = set.type === "single" ? 1 : choiceLimit(set, ctx.variantId);
      if (max !== null && picked.length > max)
        out.problems[set.id] = `${set.label}: choose up to ${max}.`;
      if (!picked.length) {
        if (!out.problems[set.id]) missing();
        continue;
      }
      let each = 0;
      let once = 0;
      for (const c of picked) {
        const a = choiceAmount(c, ctx.variantPriceCents);
        each += a.each;
        once += a.once;
      }
      out.eachCents += each;
      out.onceCents += once;
      out.clean[set.id] = { choices: picked.map((c) => c.id) };
      const amountCents = each * ctx.quantity + once;
      out.display.push({
        label: set.label,
        value: picked.map((c) => c.label).join(", "),
        ...(amountCents ? { amountCents } : {}),
      });
    } else if (set.type === "upload") {
      const files = [...new Set(given.files ?? [])].filter((f) => UUID.test(f)).slice(0, MAX_FILES);
      if (!files.length) {
        missing();
        continue;
      }
      out.clean[set.id] = { files };
      out.display.push({
        label: set.label,
        value: files.length === 1 ? "1 photo" : `${files.length} photos`,
        files,
      });
    } else {
      const text = (given.text ?? "").trim();
      if (!text) {
        missing();
        continue;
      }
      if (text.length > TEXT_MAX[set.type])
        out.problems[set.id] = `${set.label}: up to ${TEXT_MAX[set.type]} characters.`;
      out.clean[set.id] = { text };
      out.display.push({ label: set.label, value: text });
    }
  }
  return out;
}

function verb(type: OptionSetType): string {
  if (type === "single") return "choose one";
  if (type === "multiple") return "choose at least one";
  return type === "upload" ? "add a photo" : "fill this in";
}

/** Two lines with the same key are the same item and share one line in the bag. */
export function lineKey(variantId: string, selections: CartSelections): string {
  const parts = Object.keys(selections)
    .sort()
    .map((id) => {
      const s = selections[id]!;
      return [id, [...(s.choices ?? [])].sort(), s.text ?? "", s.files ?? []];
    });
  return JSON.stringify([variantId, parts]);
}
