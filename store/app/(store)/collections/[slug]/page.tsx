import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import {
  collectionFilter,
  getCollectionBySlug,
  listCollections,
  listProducts,
} from "@/server/catalog/queries";
import { CollectionNav, FilterBar, parseSort } from "@/store/filters";
import { ProductGrid } from "@/store/product-card";
import { mediaSrc } from "@/ui/media";
import { EmptyState } from "@/ui/surface";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ sort?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = await getCollectionBySlug(getDb(), (await params).slug);
  if (!c) return {};
  return {
    title: c.seoTitle || c.title,
    description: c.seoDescription || c.description.slice(0, 160) || undefined,
    openGraph: c.image ? { images: [mediaSrc(c.image, 1280)] } : undefined,
  };
}

export default async function CollectionPage({ params, searchParams }: Props) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const db = getDb();
  const c = await getCollectionBySlug(db, slug);
  if (!c) notFound();
  const [base, collections] = await Promise.all([collectionFilter(db, c), listCollections(db)]);
  const sort = sp.sort ? parseSort(sp.sort) : c.kind === "manual" ? undefined : "featured";
  const products = await listProducts(db, { ...base, sort });
  return (
    <div className="store-wrap pt-12">
      <header className="mx-auto mb-10 max-w-3xl text-center">
        <h1 className="heading-page">{c.title}</h1>
        {c.description ? <p className="mt-4 whitespace-pre-line">{c.description}</p> : null}
      </header>
      <CollectionNav collections={collections} current={c.slug} />
      <FilterBar base={`/collections/${c.slug}`} params={sp} count={products.length} />
      {products.length ? (
        <ProductGrid products={products} />
      ) : (
        <EmptyState title="Nothing here yet">Check back soon.</EmptyState>
      )}
    </div>
  );
}
