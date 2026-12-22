import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import { availableQuantity, stockMessage } from "@/server/catalog/pricing";
import { getProductBySlug, listProducts } from "@/server/catalog/queries";
import { isInWishlist } from "@/server/customers/service";
import { getCustomer } from "@/server/customers/session";
import { productReviews } from "@/server/reviews/service";
import { getSetting } from "@/server/settings/service";
import { WishlistButton } from "@/store/account/wishlist-button";
import { ProductGrid } from "@/store/product-card";
import { PurchasePanel } from "@/store/purchase-panel";
import { ReviewsSection } from "@/store/reviews-section";
import { Track } from "@/store/track";
import { mediaSrc } from "@/ui/media";

function JsonLd({ data }: { data: unknown }) {
  const __html = JSON.stringify(data).replace(/</g, "\\u003c");
  // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD with "<" escaped, from our own data
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html }} />;
}

type Props = { params: Promise<{ slug: string }> };

const load = cache((slug: string) => getProductBySlug(getDb(), slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await load((await params).slug);
  if (!d) return {};
  const img = d.images[0]?.media;
  return {
    title: d.product.seoTitle || d.product.title,
    description: d.product.seoDescription || d.product.subtitle || d.product.description.slice(0, 160),
    openGraph: { type: "website", images: img ? [mediaSrc(img, 1280)] : undefined },
  };
}

export default async function ProductPage({ params }: Props) {
  const d = await load((await params).slug);
  if (!d) notFound();
  const db = getDb();
  const [inv, limits, calendar, delivery, profile, customer, reviews] = await Promise.all([
    getSetting(db, "inventory.defaults"),
    getSetting(db, "orders.limits"),
    getSetting(db, "fulfilment.calendar"),
    getSetting(db, "fulfilment.delivery"),
    getSetting(db, "store.profile"),
    getCustomer(),
    productReviews(getDb(), d.product.id),
  ]);
  const p = d.product;
  const related = (await listProducts(db, { tags: p.tags.length ? p.tags : undefined, limit: 5 }))
    .filter((x) => x.id !== p.id)
    .slice(0, 4);
  const lead = p.leadTimeDays ?? calendar.defaultLeadDays;
  const notes = [
    `Baked to order. Please order at least ${lead >= 60 ? `${Math.round(lead / 30)} months` : `${lead} days`} ahead.`,
    p.minQuantity > 1 ? `Minimum order: ${p.minQuantity}.` : "",
    p.deliveryOnly
      ? "Delivery only. We bring it to you and set it up."
      : `Collect from our studio, or have it delivered within ${delivery.maxKm} km.`,
  ].filter(Boolean);
  const prices = d.variants.map((v) => v.priceCents);
  const anyInStock = d.variants.some((v) => availableQuantity(v) > 0);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    description: p.description.slice(0, 500),
    image: d.images.slice(0, 3).map((i) => mediaSrc(i.media, 1280)),
    brand: { "@type": "Brand", name: profile.name },
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "ZAR",
      lowPrice: (Math.min(...prices) / 100).toFixed(2),
      highPrice: (Math.max(...prices) / 100).toFixed(2),
      availability: anyInStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    },
    ...(reviews.count
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: reviews.average.toFixed(1),
            reviewCount: reviews.count,
          },
        }
      : {}),
  };

  return (
    <div className="store-wrap pt-10 sm:pt-14">
      <JsonLd data={jsonLd} />
      <Track type="product_view" productId={p.id} />
      <PurchasePanel
        productId={p.id}
        title={p.title}
        subtitle={p.subtitle}
        options={d.options.map((o) => ({ name: o.name, values: o.values }))}
        variants={d.variants.map((v) => {
          const a = availableQuantity(v);
          return {
            id: v.id,
            title: v.title,
            options: v.options,
            priceCents: v.priceCents,
            compareAtCents: v.compareAtCents,
            stock: stockMessage(v, v.lowStockThreshold ?? inv.lowStockThreshold),
            available: Number.isFinite(a) ? a : null,
          };
        })}
        images={d.images}
        priceBreaks={d.priceBreaks}
        optionSets={d.optionSets}
        minQuantity={p.minQuantity}
        maxQuantity={limits.maxQuantityPerLine}
        notes={notes}
        description={
          p.description ? (
            <div className="space-y-4 text-[15px] leading-loose">
              {p.description.split(/\n{2,}/).map((para, i) => (
                <p key={i} className="whitespace-pre-line">
                  {para}
                </p>
              ))}
            </div>
          ) : null
        }
        wishlist={
          <WishlistButton
            productId={p.id}
            saved={customer ? await isInWishlist(db, customer.id, p.id) : false}
            backTo={`/products/${p.slug}`}
          />
        }
      />

      <ReviewsSection data={reviews} />

      {related.length ? (
        <section className="mt-24">
          <h2 className="heading-section mb-8 text-center">You may also like</h2>
          <ProductGrid products={related} />
        </section>
      ) : null}
    </div>
  );
}
