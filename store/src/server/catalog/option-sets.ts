import { randomBytes } from "node:crypto";
import { asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { CHOICE_PRICINGS, OPTION_SET_TYPES, type OptionChoice } from "@/db/schema/catalog";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";
import type { ProductOptionSet } from "./selections";

/**
 * Option sets: flavours, icing colours, toppers and wording, each shared by any number of products.
 * Adding a flavour to a set offers it on every product that uses the set.
 */
const T = schema;

/** The option sets of these products, in display order. */
export async function optionSetsFor(
  db: DbOrTx,
  productIds: string[],
): Promise<Map<string, ProductOptionSet[]>> {
  const out = new Map<string, ProductOptionSet[]>();
  if (!productIds.length) return out;
  const rows = await db
    .select({ link: T.productOptionSets, set: T.optionSets })
    .from(T.productOptionSets)
    .innerJoin(T.optionSets, eq(T.optionSets.id, T.productOptionSets.optionSetId))
    .where(inArray(T.productOptionSets.productId, productIds))
    .orderBy(asc(T.productOptionSets.position));
  for (const { link, set } of rows) {
    const list = out.get(link.productId) ?? [];
    list.push({
      id: set.id,
      label: set.label,
      help: set.help,
      type: set.type,
      required: link.required,
      choices: set.choices,
      limits: link.limits,
    });
    out.set(link.productId, list);
  }
  return out;
}

const choiceSchema = z.object({
  id: z.string().max(60).default(""),
  label: z.string().trim().min(1, "Give every choice a name").max(120),
  pricing: z.enum(CHOICE_PRICINGS),
  amount: z.number().int().min(0, "Amounts cannot be negative").max(10_000_000),
  active: z.boolean(),
});

export const optionSetSchema = z
  .object({
    name: z.string().trim().min(2, "Enter a name").max(120),
    label: z.string().trim().min(1, "Enter what the customer reads").max(120),
    help: z.string().trim().max(500).default(""),
    type: z.enum(OPTION_SET_TYPES),
    choices: z.array(choiceSchema).max(100).default([]),
  })
  .superRefine((v, ctx) => {
    const picks = v.type === "single" || v.type === "multiple";
    if (picks && !v.choices.some((c) => c.active))
      ctx.addIssue({ code: "custom", path: ["choices"], message: "Add at least one choice" });
    const labels = v.choices.map((c) => c.label.toLowerCase());
    if (new Set(labels).size !== labels.length)
      ctx.addIssue({ code: "custom", path: ["choices"], message: "Two choices have the same name" });
    for (const c of v.choices)
      if (c.pricing === "percent" && c.amount > 500)
        ctx.addIssue({ code: "custom", path: ["choices"], message: `${c.label}: up to 500 percent` });
  });
export type OptionSetInput = z.input<typeof optionSetSchema>;

export async function listOptionSets(db: DbOrTx) {
  const [sets, uses] = await Promise.all([
    db.select().from(T.optionSets).orderBy(asc(T.optionSets.name)),
    db
      .select({ id: T.productOptionSets.optionSetId, n: count() })
      .from(T.productOptionSets)
      .groupBy(T.productOptionSets.optionSetId),
  ]);
  // Lists of choices first, since those change most: a new flavour, a price.
  const picks = (s: { choices: unknown[] }) => (s.choices.length ? 0 : 1);
  return sets
    .map((s) => ({ ...s, products: uses.find((u) => u.id === s.id)?.n ?? 0 }))
    .sort((a, b) => picks(a) - picks(b));
}

export async function getOptionSet(db: DbOrTx, id: string) {
  const [set] = await db.select().from(T.optionSets).where(eq(T.optionSets.id, id));
  if (!set) return null;
  const products = await db
    .select({ id: T.products.id, title: T.products.title })
    .from(T.productOptionSets)
    .innerJoin(T.products, eq(T.products.id, T.productOptionSets.productId))
    .where(eq(T.productOptionSets.optionSetId, id))
    .orderBy(asc(T.products.title));
  return { ...set, products };
}

/** Create or change a set. Choices keep their id, so a renamed flavour stays chosen in open bags. */
export async function saveOptionSet(
  db: DbOrTx,
  actor: Actor,
  id: string | null,
  raw: OptionSetInput,
): Promise<string> {
  const parsed = optionSetSchema.safeParse(raw);
  if (!parsed.success)
    throw new UserError(
      parsed.error.issues[0]?.message ?? "Some fields need attention",
      Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? ""), i.message])),
    );
  const v = parsed.data;
  const picks = v.type === "single" || v.type === "multiple";
  const [before] = id ? await db.select().from(T.optionSets).where(eq(T.optionSets.id, id)) : [];
  if (id && !before) throw new UserError("That option set was not found.");
  const known = new Set(before?.choices.map((c) => c.id));
  const choices: OptionChoice[] = picks
    ? v.choices.map((c) => ({ ...c, id: known.has(c.id) ? c.id : randomBytes(6).toString("base64url") }))
    : [];
  const values = { name: v.name, label: v.label, help: v.help, type: v.type, choices, updatedAt: new Date() };
  let setId = id;
  if (setId) await db.update(T.optionSets).set(values).where(eq(T.optionSets.id, setId));
  else {
    const [row] = await db.insert(T.optionSets).values(values).returning({ id: T.optionSets.id });
    setId = row!.id;
  }
  await audit(db, actor, {
    action: id ? "option_set.updated" : "option_set.created",
    entityType: "option_set",
    entityId: setId,
    before: before ? { name: before.name, choices: before.choices } : undefined,
    after: { name: v.name, choices },
  });
  return setId;
}

export async function deleteOptionSet(db: DbOrTx, actor: Actor, id: string): Promise<void> {
  const set = await getOptionSet(db, id);
  if (!set) return;
  if (set.products.length)
    throw new UserError(`Still used by ${set.products.length} products. Remove it from them first.`);
  await db.delete(T.optionSets).where(eq(T.optionSets.id, id));
  await audit(db, actor, {
    action: "option_set.deleted",
    entityType: "option_set",
    entityId: id,
    before: { name: set.name, choices: set.choices },
  });
}

export interface ProductSetLink {
  optionSetId: string;
  required: boolean;
  limits: Record<string, number>;
}

/** Choose which sets a product offers, in the order given. */
export async function setProductOptionSets(
  db: DbOrTx,
  actor: Actor,
  productId: string,
  links: ProductSetLink[],
): Promise<void> {
  const ids = links.map((l) => l.optionSetId);
  if (new Set(ids).size !== ids.length) throw new UserError("Each option set can be added once.");
  if (ids.length) {
    const found = await db
      .select({ id: T.optionSets.id })
      .from(T.optionSets)
      .where(inArray(T.optionSets.id, ids));
    if (found.length !== ids.length) throw new UserError("An option set no longer exists.");
  }
  await db.delete(T.productOptionSets).where(eq(T.productOptionSets.productId, productId));
  if (links.length)
    await db.insert(T.productOptionSets).values(links.map((l, position) => ({ productId, position, ...l })));
  await audit(db, actor, {
    action: "product.option_sets_set",
    entityType: "product",
    entityId: productId,
    after: links,
  });
}
