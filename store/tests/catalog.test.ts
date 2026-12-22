import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import {
  adjustStock,
  CatalogError,
  createProduct,
  saveCollection,
  setOptions,
  setPriceBreaks,
  updateVariants,
} from "@/server/catalog/admin";
import { collectionFilter, getProductBySlug, listProducts } from "@/server/catalog/queries";
import { CATALOG_TABLES, core, makeCake } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const variantsOf = (id: string) =>
  db
    .select()
    .from(schema.variants)
    .where(eq(schema.variants.productId, id))
    .orderBy(schema.variants.position);

describe("catalogue", () => {
  beforeEach(() => resetTables(db, CATALOG_TABLES));

  it("creates a product with a default variant and a unique slug", async () => {
    const a = await createProduct(db, actor, core(), 35_000);
    const b = await createProduct(db, actor, core(), 35_000);
    const [pa] = await db.select().from(schema.products).where(eq(schema.products.id, a));
    const [pb] = await db.select().from(schema.products).where(eq(schema.products.id, b));
    expect(pa!.slug).toBe("vanilla-celebration-cake");
    expect(pb!.slug).toBe("vanilla-celebration-cake-2");
    const [v] = await variantsOf(a);
    expect(v).toMatchObject({ title: "Default", priceCents: 35_000, active: true });
  });

  it("reconciles variants when options change, keeping stock and switching off removed sizes", async () => {
    const id = await createProduct(db, actor, core(), 35_000);
    const [original] = await variantsOf(id);
    await db.update(schema.variants).set({ onHand: 7 }).where(eq(schema.variants.id, original!.id));

    await setOptions(db, actor, id, [{ name: "Size", values: ["S", "M", "L"] }]);
    let vs = await variantsOf(id);
    expect(vs.map((v) => v.title)).toEqual(["S", "M", "L"]);
    expect(vs[0]!.id).toBe(original!.id);
    expect(vs[0]!.onHand).toBe(7);

    await setOptions(db, actor, id, [
      { name: "Size", values: ["S", "M"] },
      { name: "Colour", values: ["Black"] },
    ]);
    vs = await variantsOf(id);
    const active = vs.filter((v) => v.active);
    expect(active.map((v) => v.title)).toEqual(["S / Black", "M / Black"]);
    expect(vs.filter((v) => !v.active).length).toBeGreaterThan(0);
  });

  it("refuses more than 200 variants and duplicate option names", async () => {
    const id = await createProduct(db, actor, core(), 1_000);
    const many = Array.from({ length: 15 }, (_, i) => `v${i}`);
    await expect(
      setOptions(db, actor, id, [
        { name: "A", values: many },
        { name: "B", values: many },
      ]),
    ).rejects.toThrow(/200/);
    await expect(
      setOptions(db, actor, id, [
        { name: "Size", values: ["S"] },
        { name: "size", values: ["M"] },
      ]),
    ).rejects.toBeInstanceOf(CatalogError);
  });

  it("validates variant edits", async () => {
    const { id, variants } = await makeCake(db);
    const row = (over: Record<string, unknown>) => ({
      id: variants[0]!.id,
      sku: "FOFT-S",
      priceCents: 35_000,
      compareAtCents: null,
      stockMode: "tracked",
      lowStockThreshold: null,
      active: true,
      ...over,
    });
    await expect(updateVariants(db, actor, id, [row({ compareAtCents: 30_000 })])).rejects.toThrow(/higher/);
    const other = await makeCake(db, { title: "Grace Cake" });
    await expect(updateVariants(db, actor, id, [row({ sku: other.variants[0]!.sku })])).rejects.toThrow(
      /already used/,
    );
    await updateVariants(db, actor, id, [row({ sku: "foft-small", priceCents: 36_000 })]);
    expect((await variantsOf(id))[0]).toMatchObject({ sku: "FOFT-SMALL", priceCents: 36_000 });
  });

  it("records every stock change and refuses negative stock", async () => {
    const { variants } = await makeCake(db, {}, 0);
    const v = variants[0]!.id;
    expect(
      await adjustStock(db, actor, {
        variantId: v,
        mode: "add",
        quantity: 12,
        reason: "received",
        note: "Printer batch 4",
      }),
    ).toBe(12);
    expect(
      await adjustStock(db, actor, { variantId: v, mode: "set", quantity: 10, reason: "correction" }),
    ).toBe(10);
    await expect(
      adjustStock(db, actor, { variantId: v, mode: "add", quantity: -11, reason: "adjusted" }),
    ).rejects.toThrow(/below zero/);
    const moves = await db
      .select()
      .from(schema.inventoryMovements)
      .where(eq(schema.inventoryMovements.variantId, v));
    expect(moves.map((m) => [m.delta, m.onHandAfter])).toEqual([
      [12, 12],
      [-2, 10],
    ]);
  });

  it("requires falling prices for larger quantities", async () => {
    const { id } = await makeCake(db);
    await expect(
      setPriceBreaks(db, actor, id, [
        { minQty: 10, unitPriceCents: 30_000 },
        { minQty: 50, unitPriceCents: 31_000 },
      ]),
    ).rejects.toThrow(/lower/);
    await setPriceBreaks(db, actor, id, [
      { minQty: 50, unitPriceCents: 25_000 },
      { minQty: 10, unitPriceCents: 30_000 },
    ]);
    const detail = await getProductBySlug(db, "vanilla-celebration-cake");
    expect(detail!.priceBreaks).toEqual([
      { minQty: 10, unitPriceCents: 30_000 },
      { minQty: 50, unitPriceCents: 25_000 },
    ]);
  });

  it("lists only active, priced products and filters them", async () => {
    await makeCake(db, { title: "Faith Cake", tags: ["faith"] });
    await makeCake(db, { title: "Hope Cake", tags: ["hope"] });
    await createProduct(db, actor, core({ title: "Hidden Draft" }), 10_000);
    expect((await listProducts(db)).map((p) => p.title).sort()).toEqual(["Faith Cake", "Hope Cake"]);
    expect((await listProducts(db, { tags: ["hope"] })).map((p) => p.title)).toEqual(["Hope Cake"]);
    expect((await listProducts(db, { q: "fai" })).map((p) => p.title)).toEqual(["Faith Cake"]);
    expect((await listProducts(db, { size: "M" })).length).toBe(2);
    expect((await listProducts(db, { size: "XL" })).length).toBe(0);
  });

  it("shows sold out when no tracked stock is free", async () => {
    await makeCake(db, {}, 0);
    expect((await listProducts(db))[0]!.soldOut).toBe(true);
  });

  it("builds manual and rule collections", async () => {
    const a = await makeCake(db, { title: "Faith Cake", tags: ["faith"] });
    const b = await makeCake(db, { title: "Hope Cake", tags: ["hope"] });
    const manual = await saveCollection(
      db,
      actor,
      null,
      { title: "Staff Picks", kind: "manual", status: "active" },
      [b.id, a.id],
    );
    const [mc] = await db.select().from(schema.collections).where(eq(schema.collections.id, manual));
    const picks = await listProducts(db, await collectionFilter(db, mc!));
    expect(picks.map((p) => p.title).sort()).toEqual(["Faith Cake", "Hope Cake"]);

    const rule = await saveCollection(db, actor, null, {
      title: "Hope",
      kind: "rule",
      rule: { tags: ["hope"] },
      status: "active",
    });
    const [rc] = await db.select().from(schema.collections).where(eq(schema.collections.id, rule));
    expect((await listProducts(db, await collectionFilter(db, rc!))).map((p) => p.title)).toEqual([
      "Hope Cake",
    ]);
  });
});
