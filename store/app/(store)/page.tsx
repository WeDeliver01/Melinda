import type { Metadata } from "next";
import Link from "next/link";
import { HOME_STATEMENT } from "@/content/original-copy";
import type { PageSection } from "@/content/sections";
import { getDb } from "@/db/client";
import { listProducts } from "@/server/catalog/queries";
import { publishedHome } from "@/server/content/pages";
import { getStoreChrome } from "@/store/chrome";
import { ProductGrid } from "@/store/product-card";
import { Sections } from "@/store/sections/render";
import { buttonClass } from "@/ui/button";

export async function generateMetadata(): Promise<Metadata> {
  const page = await publishedHome(getDb());
  if (!page) return {};
  return {
    ...(page.seoTitle ? { title: { absolute: page.seoTitle } } : {}),
    ...(page.seoDescription ? { description: page.seoDescription } : {}),
  };
}

/** The home page from Design, Pages once published. Until then, this built-in layout. */
export default async function Home() {
  const db = getDb();
  const page = await publishedHome(db);
  if (page?.published) return <Sections sections={page.published as PageSection[]} />;
  const [{ profile }, featured] = await Promise.all([
    getStoreChrome(),
    listProducts(db, { sort: "featured", limit: 8 }),
  ]);
  return (
    <>
      <section className="mt-[5px] bg-mist pt-[6%] pb-[8%] text-center">
        <div className="store-wrap">
          <h1 className="heading-page">{profile.tagline || HOME_STATEMENT}</h1>
          <Link href="/shop" className={buttonClass("brand", "lg", "mt-8")}>
            Shop
          </Link>
        </div>
      </section>
      {featured.length ? (
        <section className="store-wrap py-16">
          <ProductGrid products={featured} />
        </section>
      ) : null}
    </>
  );
}
