import { and, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { Actor } from "@/server/audit";
import { randsToCents } from "@/server/settings/fields";
import { adjustStock, CatalogError, createProduct, setOptions, updateProduct, updateVariants } from "./admin";
import { comboKey } from "./slug";

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null || v === undefined ? "" : String(v);
          return /[",\n\r]/.test(s) || /^[=+\-@\t\r]/.test(s)
            ? `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
            : s;
        })
        .join(","),
    )
    .join("\r\n");
}

export const CSV_COLUMNS = [
  "slug",
  "title",
  "status",
  "subtitle",
  "description",
  "tags",
  "option1_name",
  "option1_value",
  "option2_name",
  "option2_value",
  "sku",
  "price",
  "compare_at",
  "stock",
  "stock_mode",
  "min_quantity",
  "lead_time_days",
  "delivery_only",
] as const;

export interface ImportReport {
  created: number;
  updated: number;
  variants: number;
  errors: string[];
}

/**
 * Import products from CSV, one row per variant, grouped by slug. Existing products (same slug)
 * are updated; stock in the file replaces stock on hand and is recorded as a correction.
 * Each product is imported in its own savepoint so one bad product does not stop the rest.
 */
export async function importProductsCsv(db: DbOrTx, actor: Actor, text: string): Promise<ImportReport> {
  const rows = parseCsv(text);
  const header = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const missing = ["slug", "title", "price"].filter((c) => !header.includes(c));
  if (missing.length) throw new CatalogError(`The file is missing columns: ${missing.join(", ")}`);
  const get = (r: string[], c: string) => (r[header.indexOf(c)] ?? "").trim();

  const groups = new Map<string, { line: number; row: string[] }[]>();
  rows.forEach((row, i) => {
    const slug = get(row, "slug").toLowerCase();
    if (!slug) return;
    groups.set(slug, [...(groups.get(slug) ?? []), { line: i + 2, row }]);
  });

  const report: ImportReport = { created: 0, updated: 0, variants: 0, errors: [] };
  for (const [slug, items] of groups) {
    const first = items[0]!.row;
    try {
      await db.transaction(async (tx) => {
        const status = (get(first, "status") || "draft") as "draft" | "active" | "archived";
        const firstPrice = randsToCents(get(first, "price"));
        if (Number.isNaN(firstPrice))
          throw new CatalogError(`line ${items[0]!.line}: price is not an amount`);
        const [existing] = await tx.select().from(schema.products).where(eq(schema.products.slug, slug));
        // A column left out of the file keeps what the product already has.
        const keep = <T>(column: string, read: (v: string) => T, current: T | undefined, empty: T): T =>
          header.includes(column) ? read(get(first, column)) : (current ?? empty);
        const text = (v: string) => v;
        const core = {
          title: get(first, "title"),
          slug,
          subtitle: keep("subtitle", text, existing?.subtitle, ""),
          description: keep("description", text, existing?.description, ""),
          tags: keep(
            "tags",
            (v) =>
              v
                .split(/[;|]/)
                .map((t) => t.trim())
                .filter(Boolean),
            existing?.tags,
            [],
          ),
          featured: existing?.featured ?? false,
          seoTitle: existing?.seoTitle ?? "",
          seoDescription: existing?.seoDescription ?? "",
          sortOrder: existing?.sortOrder ?? 0,
          minQuantity: keep("min_quantity", (v) => Number(v) || 1, existing?.minQuantity, 1),
          leadTimeDays: keep(
            "lead_time_days",
            (v) => (v === "" ? null : Number(v)),
            existing?.leadTimeDays,
            null,
          ),
          deliveryOnly: keep(
            "delivery_only",
            (v) => /^(yes|true|1)$/i.test(v),
            existing?.deliveryOnly,
            false,
          ),
        };
        let productId: string;
        if (existing) {
          productId = existing.id;
          await updateProduct(tx, actor, productId, {
            ...core,
            status: existing.status === "active" ? "draft" : existing.status,
          });
          report.updated++;
        } else {
          productId = await createProduct(tx, actor, { ...core, status: "draft" }, firstPrice);
          report.created++;
        }
        const optionNames = [get(first, "option1_name"), get(first, "option2_name")].filter(Boolean);
        const options = optionNames.map((name, i) => ({
          name,
          values: [...new Set(items.map((it) => get(it.row, `option${i + 1}_value`)).filter(Boolean))],
        }));
        await setOptions(tx, actor, productId, options, firstPrice);
        const vs = await tx
          .select()
          .from(schema.variants)
          .where(and(eq(schema.variants.productId, productId), eq(schema.variants.active, true)));
        const updates = [];
        for (const it of items) {
          const combo: Record<string, string> = {};
          optionNames.forEach((n, i) => {
            combo[n] = get(it.row, `option${i + 1}_value`);
          });
          const v = vs.find((x) => comboKey(x.options, optionNames) === comboKey(combo, optionNames));
          if (!v) throw new CatalogError(`line ${it.line}: option values do not match`);
          const price = randsToCents(get(it.row, "price"));
          const compare = get(it.row, "compare_at") ? randsToCents(get(it.row, "compare_at")) : null;
          if (Number.isNaN(price) || (compare !== null && Number.isNaN(compare)))
            throw new CatalogError(`line ${it.line}: price is not an amount`);
          const mode = (get(it.row, "stock_mode") || (get(it.row, "stock") ? "tracked" : v.stockMode)) as
            | "tracked"
            | "made_to_order"
            | "untracked";
          updates.push({
            id: v.id,
            sku: get(it.row, "sku") || v.sku,
            priceCents: price,
            compareAtCents: compare,
            stockMode: mode,
            lowStockThreshold: v.lowStockThreshold,
            active: true,
          });
          const stock = get(it.row, "stock");
          if (stock !== "") {
            const n = Number(stock);
            if (!Number.isInteger(n) || n < 0)
              throw new CatalogError(`line ${it.line}: stock must be a whole number`);
            await adjustStock(tx, actor, {
              variantId: v.id,
              mode: "set",
              quantity: n,
              reason: "correction",
              note: "CSV import",
            });
          }
          report.variants++;
        }
        await updateVariants(tx, actor, productId, updates);
        if (status === "active") await updateProduct(tx, actor, productId, { ...core, status: "active" });
      });
    } catch (err) {
      report.errors.push(`${slug}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return report;
}

export async function exportProductsCsv(db: DbOrTx): Promise<string> {
  const ps = await db.select().from(schema.products).orderBy(schema.products.title);
  const vs = await db
    .select()
    .from(schema.variants)
    .where(eq(schema.variants.active, true))
    .orderBy(schema.variants.position);
  const opts = await db.select().from(schema.productOptions).orderBy(schema.productOptions.position);
  const out: (string | number | null)[][] = [[...CSV_COLUMNS]];
  for (const p of ps) {
    const names = opts.filter((o) => o.productId === p.id).map((o) => o.name);
    for (const v of vs.filter((x) => x.productId === p.id)) {
      out.push([
        p.slug,
        p.title,
        p.status,
        p.subtitle,
        p.description,
        p.tags.join(";"),
        names[0] ?? "",
        names[0] ? (v.options[names[0]] ?? "") : "",
        names[1] ?? "",
        names[1] ? (v.options[names[1]] ?? "") : "",
        v.sku,
        (v.priceCents / 100).toFixed(2),
        v.compareAtCents === null ? "" : (v.compareAtCents / 100).toFixed(2),
        v.stockMode === "tracked" ? v.onHand : "",
        v.stockMode,
        p.minQuantity,
        p.leadTimeDays ?? "",
        p.deliveryOnly ? "yes" : "",
      ]);
    }
  }
  return toCsv(out);
}
