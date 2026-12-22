import type { ProductCard as Card } from "@/server/catalog/queries";
import { FastLink } from "@/ui/fast-link";
import { mediaSrc, mediaSrcSet } from "@/ui/media";
import { Price } from "./price";

const SIZES = "(min-width: 960px) 260px, (min-width: 768px) 30vw, 45vw";

/** Photo and name, centred, with a second photo on hover. */
export function ProductCard({ p, priority }: { p: Card; priority?: boolean }) {
  return (
    <FastLink href={`/products/${p.slug}`} className="group block text-center">
      <div className="relative aspect-[2/3] overflow-hidden bg-mist">
        {p.image ? (
          <>
            {/* biome-ignore lint/performance/noImgElement: served pre-sized from /media */}
            <img
              src={mediaSrc(p.image, 640)}
              srcSet={mediaSrcSet(p.image)}
              sizes={SIZES}
              alt={p.image.alt || p.title}
              loading={priority ? "eager" : "lazy"}
              className="h-full w-full object-cover"
            />
            {p.hoverImage ? (
              // biome-ignore lint/performance/noImgElement: served pre-sized from /media
              <img
                src={mediaSrc(p.hoverImage, 640)}
                srcSet={mediaSrcSet(p.hoverImage)}
                sizes={SIZES}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-250 group-hover:opacity-100"
              />
            ) : null}
          </>
        ) : (
          <div className="heading-page flex h-full items-center justify-center px-4">{p.title}</div>
        )}
        {p.soldOut ? (
          <span className="absolute inset-x-0 bottom-0 bg-paper/80 py-1.5 text-[14px]">Sold out</span>
        ) : null}
      </div>
      <div className="pt-[15px] leading-[1.5]">
        <h3 className="text-[17px] text-[#222]">{p.title}</h3>
        <Price
          cents={p.minPriceCents}
          compareAt={p.compareAtCents}
          from={p.maxPriceCents > p.minPriceCents}
          className="ui mt-1 block text-[13px]"
        />
      </div>
    </FastLink>
  );
}

export function ProductGrid({ products }: { products: Card[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-10 md:grid-cols-3 lg:grid-cols-4">
      {products.map((p, i) => (
        <ProductCard key={p.id} p={p} priority={i < 4} />
      ))}
    </div>
  );
}
