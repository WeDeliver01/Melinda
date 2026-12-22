import type { Metadata } from "next";
import type { PageSection } from "@/content/sections";
import { getDb } from "@/db/client";
import { listCollections, listProducts } from "@/server/catalog/queries";
import { publishedPageBySlug } from "@/server/content/pages";
import { CollectionNav, FilterBar, parseSort } from "@/store/filters";
import { ProductGrid } from "@/store/product-card";
import { Sections } from "@/store/sections/render";
import { EmptyState } from "@/ui/surface";

export async function generateMetadata(): Promise<Metadata> {
  const intro = await publishedPageBySlug(getDb(), "shop");
  return { title: intro?.seoTitle || "Shop", description: intro?.seoDescription || undefined };
}

export default async function Shop({ searchParams }: { searchParams: Promise<{ sort?: string }> }) {
  const params = await searchParams;
  const db = getDb();
  const [products, collections, intro] = await Promise.all([
    listProducts(db, { sort: parseSort(params.sort) }),
    listCollections(db),
    // The words above the products, edited in Design, Pages.
    publishedPageBySlug(db, "shop"),
  ]);
  return (
    <>
      {intro?.published ? (
        <Sections sections={intro.published as PageSection[]} />
      ) : (
        <h1 className="heading-page py-12 text-center">Shop</h1>
      )}
      <div className="store-wrap">
        <CollectionNav collections={collections} />
        <FilterBar base="/shop" params={params} count={products.length} />
        {products.length ? (
          <ProductGrid products={products} />
        ) : (
          <EmptyState title="Nothing here yet">Check back soon.</EmptyState>
        )}
      </div>
    </>
  );
}
