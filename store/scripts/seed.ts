import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { FAQS } from "@/content/original-copy";
import { createDb, type DbOrTx, schema } from "@/db/client";
import type { OptionSetType } from "@/db/schema/catalog";
import {
  addProductImage,
  createProduct,
  saveCollection,
  setOptions,
  setProductCollections,
  updateVariants,
} from "@/server/catalog/admin";
import { type OptionSetInput, saveOptionSet, setProductOptionSets } from "@/server/catalog/option-sets";
import { comboKey } from "@/server/catalog/slug";
import { ensureDefaultPages } from "@/server/content/pages";
import { saveFaq } from "@/server/content/site";
import { saveImage } from "@/server/media/store";
import type { SettingKey } from "@/server/settings/registry";
import { updateSetting } from "@/server/settings/service";

/**
 * Fill an empty store with Melinda's products, options, photos, pages, questions and business
 * details. Runs once: after that everything is edited in the admin, and running it again changes
 * nothing. If it stops half way, run it again; photos already stored are not stored twice.
 *
 *   docker compose -f compose.prod.yml run --rm migrate node dist/scripts/seed.mjs
 */
interface Seed {
  collections: { title: string; status: "draft" | "active" }[];
  optionSets: (Omit<OptionSetInput, "type" | "choices"> & {
    type: OptionSetType;
    choices: { label: string; pricing: "once" | "each" | "percent"; amount: number }[];
  })[];
  products: {
    title: string;
    slug: string;
    status: "draft" | "active";
    description: string;
    categories: string[];
    minQuantity: number;
    leadTimeDays: number | null;
    deliveryOnly: boolean;
    images: string[];
    priceCents: number;
    options: { name: string; values: string[] }[];
    variants: { options: Record<string, string>; priceCents: number }[];
    /** `limits` is keyed by the option value of the size it applies to, "*" for any size. */
    optionSets: { set: string; required: boolean; limits: Record<string, number> }[];
  }[];
}

const T = schema;
const ACTOR = { id: null, email: "cli:seed" };
const HOME_BANNER = "2020_09_homepage2-1";
const LOGO = "2020_09_Logo-01-2";
const ROUND_LOGO = "2020_09_logo2-01";

const SETTINGS: Partial<Record<SettingKey, unknown>> = {
  "store.profile": {
    name: "Melinda's Kitchen",
    tagline: "Online celebration and wedding cake ordering, Pretoria",
    supportEmail: "info@melindaskitchen.co.za",
    supportPhone: "071 676 6777",
    whatsappNumber: "27716766777",
    instagram: "https://www.instagram.com/melindas_kitchen_",
    facebook: "https://www.facebook.com/melindaskitchen1",
  },
  // Only the area. The street address is entered in the admin, never in this file.
  "fulfilment.studio": { area: "Faerie Glen, Pretoria", address: "" },
  "orders.numbering": { prefix: "MK" },
};

async function storePhotos(db: DbOrTx, folder: string): Promise<Map<string, string>> {
  const rows = await db.select({ id: T.media.id, name: T.media.originalName }).from(T.media);
  const have = new Map(rows.map((r) => [r.name ?? "", r.id]));
  const waiting = (await readdir(folder)).filter((f) => f.endsWith(".webp") && !have.has(f));
  const work = async () => {
    for (let f = waiting.pop(); f; f = waiting.pop()) {
      const file = new File([new Uint8Array(await readFile(join(folder, f)))], f, { type: "image/webp" });
      try {
        have.set(f, (await saveImage(db, file)).id);
      } catch (err) {
        console.warn(`Skipped ${f}: ${err instanceof Error ? err.message : err}`);
      }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  return new Map([...have].map(([name, id]) => [name.replace(/\.webp$/, ""), id]));
}

async function fill(db: DbOrTx, seed: Seed, photos: Map<string, string>) {
  const photo = (name: string) => photos.get(name === "BANNER" ? HOME_BANNER : name) ?? "";

  const collections = new Map<string, string>();
  for (const [sortOrder, c] of seed.collections.entries()) {
    const cover = seed.products.find((p) => p.categories.includes(c.title) && p.images[0])?.images[0];
    collections.set(
      c.title,
      await saveCollection(db, ACTOR, null, {
        ...c,
        kind: "manual",
        sortOrder,
        mediaId: (cover && photo(cover.replace(/\.webp$/, ""))) || null,
      }),
    );
  }

  const sets = new Map<string, string>();
  for (const s of seed.optionSets)
    sets.set(
      s.name,
      await saveOptionSet(db, ACTOR, null, {
        ...s,
        choices: s.choices.map((c) => ({ ...c, id: "", active: true })),
      }),
    );

  for (const [sortOrder, p] of seed.products.entries()) {
    const id = await createProduct(db, ACTOR, { ...p, sortOrder }, p.priceCents);
    const names = p.options.map((o) => o.name);
    if (p.options.length) await setOptions(db, ACTOR, id, p.options, p.priceCents);
    const variants = await db.select().from(T.variants).where(eq(T.variants.productId, id));
    const price = new Map(p.variants.map((v) => [comboKey(v.options, names), v.priceCents]));
    if (p.options.length)
      await updateVariants(
        db,
        ACTOR,
        id,
        variants.map((v) => {
          const priceCents = price.get(comboKey(v.options, names));
          if (priceCents === undefined) throw new Error(`${p.title}: no price for ${v.title}`);
          return { ...v, priceCents };
        }),
      );
    await setProductOptionSets(
      db,
      ACTOR,
      id,
      p.optionSets.map((o) => {
        const optionSetId = sets.get(o.set);
        if (!optionSetId) throw new Error(`${p.title}: unknown option set ${o.set}`);
        const limits: Record<string, number> = {};
        for (const [value, n] of Object.entries(o.limits)) {
          if (value === "*") limits["*"] = n;
          else for (const v of variants) if (Object.values(v.options).includes(value)) limits[v.id] = n;
        }
        return { optionSetId, required: o.required, limits };
      }),
    );
    for (const f of p.images) {
      const mediaId = photo(f.replace(/\.webp$/, ""));
      if (mediaId) await addProductImage(db, id, mediaId, p.title);
    }
    await setProductCollections(
      db,
      id,
      p.categories.map((c) => collections.get(c)!),
    );
  }

  for (const f of FAQS) await saveFaq(db, ACTOR, null, { ...f, group: "General", published: true });
  await ensureDefaultPages(db, { all: true, photo });
  for (const [key, value] of Object.entries(SETTINGS))
    await updateSetting(db, ACTOR, key as SettingKey, value);
  await updateSetting(db, ACTOR, "design.brand", {
    logoMediaId: photo(LOGO),
    logoHeight: 200,
    faviconMediaId: photo(ROUND_LOGO),
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const folder = [resolve("seed"), resolve(import.meta.dirname ?? ".", "../../seed")].find(existsSync);
  if (!folder) throw new Error("seed folder not found");
  const { db, sql } = createDb(url, 5);
  try {
    const [any] = await db.select({ id: T.products.id }).from(T.products).limit(1);
    if (any) {
      console.log("The store already has products. Nothing was changed.");
      return;
    }
    const seed: Seed = JSON.parse(await readFile(join(folder, "catalogue.json"), "utf8"));
    const photos = await storePhotos(db, join(folder, "images"));
    await db.transaction((tx) => fill(tx, seed, photos));
    console.log(`Imported ${seed.products.length} products and ${photos.size} photos.`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
