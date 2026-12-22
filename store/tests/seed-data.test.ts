import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redirectFor } from "@/content/redirects";
import { productCoreSchema } from "@/server/catalog/admin";
import { optionSetSchema } from "@/server/catalog/option-sets";
import { slugify } from "@/server/catalog/slug";

const seed = JSON.parse(readFileSync("seed/catalogue.json", "utf8"));
const LIVE = "../data/live-2026-12-22/catalogue.json";

describe("the first import", () => {
  it("holds valid products and options that refer to each other", () => {
    const sets = new Set(seed.optionSets.map((s: { name: string }) => s.name));
    expect(sets.size).toBe(seed.optionSets.length);
    for (const s of seed.optionSets) {
      const choices = s.choices.map((c: object) => ({ ...c, active: true }));
      expect(optionSetSchema.safeParse({ ...s, choices }).error?.issues, s.name).toBeUndefined();
    }
    const collections = new Set(seed.collections.map((c: { title: string }) => c.title));
    const photos = new Set(readdirSync("seed/images").map((f) => f.replace(/\.\w+$/, "")));
    for (const p of seed.products) {
      expect(productCoreSchema.safeParse(p).error?.issues, p.title).toBeUndefined();
      expect(
        p.optionSets.filter((l: { set: string }) => !sets.has(l.set)),
        p.title,
      ).toEqual([]);
      expect(
        p.categories.filter((c: string) => !collections.has(c)),
        p.title,
      ).toEqual([]);
      expect(p.images.length, p.title).toBeGreaterThan(0);
      expect(
        p.images.filter((i: string) => !photos.has(i.replace(/\.\w+$/, ""))),
        p.title,
      ).toEqual([]);
      if (p.status === "active") for (const v of p.variants) expect(v.priceCents, p.title).toBeGreaterThan(0);
    }
  });

  it("has no long dashes in the copy", () => {
    expect(JSON.stringify(seed)).not.toMatch(/[\u2013\u2014\u2212]/);
  });

  // The snapshot sits outside the store folder, so it is not there in a Docker build.
  it.skipIf(!existsSync(LIVE))("every product address of the old shop leads to the same product", () => {
    const slugs = new Set(seed.products.map((p: { slug: string }) => p.slug));
    const collections = new Set(seed.collections.map((c: { title: string }) => slugify(c.title)));
    const aliases: Record<string, string> = { Favors: "favors", Macaron: "macaron" };
    for (const p of JSON.parse(readFileSync(LIVE, "utf8"))) {
      const to = redirectFor(`/product/${p.slug}/`)!;
      expect(slugs.has(to.replace("/products/", "")), p.slug).toBe(true);
      for (const c of p.categories) {
        const old = aliases[c] ?? slugify(c);
        const target = redirectFor(`/product-category/${old}/`)!;
        expect(collections.has(target.replace("/collections/", "")), c).toBe(true);
      }
    }
  });

  it("moves old pages and leaves the new ones alone", () => {
    expect(redirectFor("/About-Me/")).toBe("/pages/about");
    expect(redirectFor("/my-account/orders/")).toBe("/account");
    for (const p of ["/", "/shop", "/checkout", "/products/cupcakes"]) expect(redirectFor(p)).toBeNull();
  });
});
