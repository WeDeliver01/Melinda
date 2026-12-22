"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, bool, num, runAdmin, str } from "@/admin/action";
import {
  addProductImage,
  CatalogError,
  createProduct,
  setOptions,
  setPriceBreaks,
  setProductCollections,
  updateProduct,
  updateProductImages,
  updateVariants,
} from "@/server/catalog/admin";
import { importProductsCsv } from "@/server/catalog/csv";
import { setProductOptionSets } from "@/server/catalog/option-sets";
import { saveImage } from "@/server/media/store";
import { randsToCents } from "@/server/settings/fields";

const linksSchema = z.array(
  z.object({
    optionSetId: z.uuid(),
    required: z.boolean(),
    limits: z.record(z.string().max(40), z.number().int().min(1).max(100)),
  }),
);

function money(form: FormData, name: string, required = true): number | null {
  const raw = str(form, name);
  if (!raw) {
    if (required) throw new CatalogError("Enter an amount", { [name]: "Enter an amount" });
    return null;
  }
  const c = randsToCents(raw);
  if (Number.isNaN(c)) throw new CatalogError("Amounts look like 350 or 349.99", { [name]: "Not an amount" });
  return c;
}

function coreFromForm(form: FormData) {
  return {
    title: str(form, "title"),
    slug: str(form, "slug") || undefined,
    subtitle: str(form, "subtitle"),
    description: String(form.get("description") ?? ""),
    status: str(form, "status"),
    tags: str(form, "tags")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
    featured: bool(form, "featured"),
    seoTitle: str(form, "seoTitle"),
    seoDescription: str(form, "seoDescription"),
    minQuantity: str(form, "minQuantity") ? num(form, "minQuantity") : 1,
    leadTimeDays: str(form, "leadTimeDays") ? num(form, "leadTimeDays") : null,
    deliveryOnly: bool(form, "deliveryOnly"),
    sortOrder: num(form, "sortOrder") || 0,
  };
}

function done(id: string) {
  revalidatePath(`/admin/products/${id}`);
  revalidatePath("/", "layout");
}

export async function createProductAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const id = await createProduct(
      tx,
      actor,
      { ...coreFromForm(form), status: "draft" },
      money(form, "price")!,
    );
    return { ok: true, message: "Created.", redirect: `/admin/products/${id}` };
  });
}

export async function saveBasicsAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    await updateProduct(tx, actor, id, coreFromForm(form));
    return "Product saved.";
  });
  done(id);
  return r;
}

export async function saveOptionsAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    const options = [0, 1, 2]
      .map((i) => ({
        name: str(form, `opt${i}.name`),
        values: str(form, `opt${i}.values`)
          .split(/\r?\n/)
          .map((v) => v.trim())
          .filter(Boolean),
      }))
      .filter((o) => o.name || o.values.length);
    await setOptions(tx, actor, id, options);
    return "Sizes saved. A new size starts at the first size's price, so check the table below.";
  });
  done(id);
  return r;
}

export async function saveVariantsAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    const ids = form.getAll("variantId").map(String);
    const rows = ids.map((v) => ({
      id: v,
      sku: str(form, `${v}.sku`),
      priceCents: money(form, `${v}.price`),
      compareAtCents: money(form, `${v}.compareAt`, false),
      stockMode: str(form, `${v}.stockMode`),
      lowStockThreshold: str(form, `${v}.lowStock`) ? num(form, `${v}.lowStock`) : null,
      active: bool(form, `${v}.active`),
    }));
    await updateVariants(tx, actor, id, rows);
    return "Variants saved.";
  });
  done(id);
  return r;
}

export async function savePriceBreaksAction(
  id: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    const rows = [0, 1, 2, 3, 4]
      .map((i) => ({ q: str(form, `break${i}.qty`), p: str(form, `break${i}.price`) }))
      .filter((r) => r.q || r.p)
      .map((r, i) => {
        const unitPriceCents = randsToCents(r.p);
        if (!r.q || Number.isNaN(unitPriceCents))
          throw new CatalogError(`Row ${i + 1} needs a quantity and a price`);
        return { minQty: Number(r.q), unitPriceCents };
      });
    await setPriceBreaks(tx, actor, id, rows);
    return "Quantity pricing saved.";
  });
  done(id);
  return r;
}

/** The picker posts its rows as one JSON field, in display order. */
export async function saveOptionSetsAction(
  id: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const r = await runAdmin(async ({ tx, actor }) => {
    const parsed = linksSchema.safeParse(JSON.parse(str(form, "links") || "[]"));
    if (!parsed.success) throw new CatalogError("Check the choices and try again.");
    await setProductOptionSets(tx, actor, id, parsed.data);
    return "Choices saved.";
  });
  done(id);
  return r;
}

export async function uploadImagesAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const files = form.getAll("images").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { ok: false, message: "Choose one or more images." };
  const r = await runAdmin(async ({ tx }) => {
    for (const f of files.slice(0, 12)) {
      const m = await saveImage(tx, f);
      await addProductImage(tx, id, m.id, "");
    }
    return `${Math.min(files.length, 12)} image${files.length === 1 ? "" : "s"} added.`;
  });
  done(id);
  return r;
}

export async function saveImagesAction(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await runAdmin(async ({ tx }) => {
    const ids = form.getAll("imageId").map(String);
    await updateProductImages(
      tx,
      id,
      ids.map((i) => ({
        id: i,
        alt: str(form, `${i}.alt`),
        optionValue: str(form, `${i}.optionValue`) || null,
        position: num(form, `${i}.position`) || 0,
        remove: bool(form, `${i}.remove`),
      })),
    );
    return "Images saved.";
  });
  done(id);
  return r;
}

export async function saveProductCollectionsAction(
  id: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const r = await runAdmin(async ({ tx }) => {
    await setProductCollections(tx, id, form.getAll("collection").map(String));
    return "Collections saved.";
  });
  done(id);
  return r;
}

export async function importCsvAction(_: ActionState, form: FormData): Promise<ActionState> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a CSV file." };
  if (file.size > 5 * 1024 * 1024) return { ok: false, message: "CSV files must be 5 MB or smaller." };
  const text = await file.text();
  const r = await runAdmin(async ({ tx, actor }) => {
    const report = await importProductsCsv(tx, actor, text);
    const summary = `${report.created} created, ${report.updated} updated, ${report.variants} variants.`;
    return {
      ok: report.errors.length === 0,
      message: report.errors.length ? `${summary} Not imported: ${report.errors.join("; ")}` : summary,
    };
  });
  revalidatePath("/admin/products");
  return r;
}
