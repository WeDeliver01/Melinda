import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  type PageSection,
  SECTIONS,
  type SectionSettings,
  type SectionType,
  sectionMediaIds,
} from "@/content/sections";
import { getDb, schema } from "@/db/client";
import { cached } from "@/server/cache";
import { collectionFilter, listCollections, listProducts } from "@/server/catalog/queries";
import { groupFaqs, listFaqs } from "@/server/content/site";
import { getSetting } from "@/server/settings/service";
import { Lightbox } from "@/store/lightbox";
import { ProductCard, ProductGrid } from "@/store/product-card";
import { Stars } from "@/store/reviews-section";
import { SliderStrip } from "@/store/slider-strip";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { type MediaRef, mediaSrc, mediaSrcSet } from "@/ui/media";
import { RichText } from "@/ui/rich-text";

type Media = Map<string, MediaRef>;
type Props<T extends SectionType> = { s: SectionSettings<T>; media: Media; first: boolean };

const TONE: Record<string, string> = { light: "", mist: "bg-mist" };
const wrap = "store-wrap";
/** Room above and below a section, as on the original. */
const pad = "py-12 sm:py-16";

function Img({
  m,
  sizes,
  className,
  priority,
  alt,
}: {
  m: MediaRef;
  sizes: string;
  className?: string;
  priority?: boolean;
  alt?: string;
}) {
  return (
    // biome-ignore lint/performance/noImgElement: served pre-sized from /media
    <img
      src={mediaSrc(m, 1280)}
      srcSet={mediaSrcSet(m)}
      sizes={sizes}
      alt={alt ?? m.alt ?? ""}
      width={m.width}
      height={m.height}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      className={className}
    />
  );
}

/** A link inside the site, or a new tab for another site. */
function SmartLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return /^(https:|mailto:|tel:)/.test(href) ? (
    <a
      href={href}
      className={className}
      {...(href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

function Btn({
  href,
  label,
  variant = "brand",
}: {
  href: string;
  label: string;
  variant?: "brand" | "secondary";
}) {
  if (!href || !label) return null;
  return (
    <SmartLink
      href={href}
      className={buttonClass(variant, "lg", "heading-small h-auto min-h-12 px-[30px] py-[11px] text-center")}
    >
      {label}
    </SmartLink>
  );
}

/** The page's first heading is gold italics (h1); later ones are capitals (h2). */
function Heading({
  children,
  first,
  className,
}: {
  children: ReactNode;
  first?: boolean;
  className?: string;
}) {
  return first ? (
    <h1 className={cn("heading-page", className)}>{children}</h1>
  ) : (
    <h2 className={cn("heading-section", className)}>{children}</h2>
  );
}

function Slider({ s, media, first }: Props<"slider">) {
  const slides = s.items.flatMap((x) => {
    const m = media.get(x.imageId);
    return m ? [{ m, href: x.href }] : [];
  });
  if (!slides.length) return null;
  return (
    <SliderStrip seconds={s.seconds}>
      {slides.map(({ m, href }, i) => {
        const img = (
          <Img
            m={m}
            sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 85vw"
            priority={first && i < 3}
            className="aspect-[2/3] h-full w-full object-cover"
          />
        );
        return (
          <li key={`${m.id}-${i}`} className="w-[85%] shrink-0 snap-start sm:w-1/2 lg:w-1/3">
            {href ? <SmartLink href={href}>{img}</SmartLink> : img}
          </li>
        );
      })}
    </SliderStrip>
  );
}

function Statement({ s, first }: Props<"statement">) {
  const Tag = first ? "h1" : "p";
  return (
    <section className={cn(TONE[s.tone], "mt-[5px] pt-[6%] pb-[8%] text-center")}>
      <div className={wrap}>
        <Tag className="heading-page text-[20px] sm:text-[24px]">{s.text}</Tag>
        {s.second ? <p className="heading-section mt-4">{s.second}</p> : null}
      </div>
    </section>
  );
}

/** A white-framed photo with a translucent plate in the middle two thirds. */
function Banner({ s, media, first }: Props<"banner">) {
  const img = s.imageId ? media.get(s.imageId) : undefined;
  return (
    <section className="photo-frame relative isolate m-[10px] py-[22%] sm:py-[15%]">
      {img ? (
        <Img
          m={img}
          sizes="100vw"
          priority={first}
          alt=""
          className="absolute inset-0 -z-10 h-full w-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 -z-10 bg-mist" aria-hidden />
      )}
      <div className="mx-auto w-[calc(100%-2rem)] bg-paper/80 px-4 pt-[2%] pb-[4%] text-center sm:w-2/3">
        {first ? (
          <h1 className="heading-page">{s.heading}</h1>
        ) : (
          <h2 className="heading-page">{s.heading}</h2>
        )}
        {s.quote ? <p className="heading-section">{s.quote}</p> : null}
        {s.buttonLabel ? (
          <div className="mt-5">
            <Btn href={s.buttonHref} label={s.buttonLabel} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Tiles({ s, media }: Props<"tiles">) {
  const items = s.items.filter((x) => x.title);
  if (!items.length) return null;
  return (
    <section className={cn(wrap, "py-[8%]")}>
      <ul
        className={cn(
          "grid grid-cols-1 gap-[30px]",
          items.length === 2 || items.length === 4 ? "sm:grid-cols-2" : "sm:grid-cols-3",
        )}
      >
        {items.map((t, i) => {
          const m = media.get(t.imageId);
          const inner = (
            <>
              {m ? (
                <Img
                  m={m}
                  alt=""
                  sizes="(min-width: 640px) 350px, 90vw"
                  className="aspect-[2/3] h-full w-full object-cover transition duration-250 group-hover:scale-[1.2] motion-reduce:transform-none"
                />
              ) : (
                <div className="aspect-[2/3] bg-mist" />
              )}
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="heading-page m-[25px] bg-paper/80 px-[25px] py-[10px]">{t.title}</span>
              </span>
            </>
          );
          return (
            <li key={`${t.title}-${i}`}>
              {t.href ? (
                <SmartLink href={t.href} className="group relative block overflow-hidden">
                  {inner}
                </SmartLink>
              ) : (
                <div className="group relative overflow-hidden">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const COLUMNS: Record<number, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-3 lg:grid-cols-4",
  5: "sm:grid-cols-3 lg:grid-cols-5",
};

function Gallery({ s, media, first }: Props<"gallery">) {
  const photos = s.items.flatMap((x) => {
    const m = media.get(x.imageId);
    return m ? [{ src: mediaSrc(m, 1280), alt: x.caption || m.alt || "", caption: x.caption, m }] : [];
  });
  if (!photos.length) return null;
  return (
    <section className={cn(wrap, pad)}>
      {s.heading ? (
        <Heading first={first} className="mb-8 text-center">
          {s.heading}
        </Heading>
      ) : null}
      <Lightbox
        photos={photos.map(({ src, alt, caption }) => ({ src, alt, caption }))}
        className={cn("grid grid-cols-2 gap-5", COLUMNS[s.columns])}
      >
        {photos.map(({ m, alt }, i) => (
          <Img
            key={`${m.id}-${i}`}
            m={m}
            alt={alt || `Photo ${i + 1}`}
            sizes="(min-width: 1024px) 220px, (min-width: 640px) 30vw, 45vw"
            className="aspect-[2/3] w-full object-cover transition duration-250 hover:opacity-90"
          />
        ))}
      </Lightbox>
    </section>
  );
}

function Buttons({ s }: Props<"buttons">) {
  if (!s.text && !s.primaryLabel) return null;
  return (
    <section className={cn(wrap, pad, "text-center")}>
      {s.text ? <p className="mx-auto mb-7 max-w-2xl whitespace-pre-line">{s.text}</p> : null}
      <div className="flex flex-wrap justify-center gap-4">
        <Btn href={s.primaryHref} label={s.primaryLabel} />
        <Btn href={s.secondaryHref} label={s.secondaryLabel} />
      </div>
    </section>
  );
}

async function Products({ s }: Props<"product_grid">) {
  const db = getDb();
  let filter = {};
  if (s.source === "collection" && s.collectionId) {
    const collectionId = s.collectionId;
    const c = await cached(`sections:collection:${collectionId}`, ["collections"], 60_000, async () => {
      const [row] = await db.select().from(schema.collections).where(eq(schema.collections.id, collectionId));
      return row ?? null;
    });
    if (!c) return null;
    filter = await collectionFilter(db, c);
  }
  const products = await listProducts(db, {
    ...filter,
    sort: s.source === "newest" ? "newest" : "featured",
    limit: s.limit,
  });
  if (!products.length) return null;
  return (
    <section className={cn(wrap, pad)}>
      {s.heading ? <Heading className="mb-8 text-center">{s.heading}</Heading> : null}
      {s.layout === "row" ? (
        <div className="flex snap-x snap-mandatory gap-5 overflow-x-auto pb-4">
          {products.map((p) => (
            <div key={p.id} className="w-[46%] shrink-0 snap-start sm:w-[30%] lg:w-[23%]">
              <ProductCard p={p} />
            </div>
          ))}
        </div>
      ) : (
        <ProductGrid products={products} />
      )}
      {s.viewAllHref ? (
        <div className="mt-10 text-center">
          <Btn href={s.viewAllHref} label="View all" />
        </div>
      ) : null}
    </section>
  );
}

async function Collections({ s }: Props<"collection_grid">) {
  const collections = (await listCollections(getDb())).slice(0, s.limit);
  if (!collections.length) return null;
  return (
    <section className={cn(wrap, pad)}>
      {s.heading ? <Heading className="mb-8 text-center">{s.heading}</Heading> : null}
      <div className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
        {collections.map((c) => (
          <Link
            key={c.id}
            href={`/collections/${c.slug}`}
            className="group relative block aspect-[4/5] overflow-hidden bg-mist"
          >
            {c.image ? (
              <Img
                m={c.image}
                alt=""
                sizes="(min-width: 1024px) 260px, (min-width: 768px) 30vw, 45vw"
                className="h-full w-full object-cover transition duration-250 group-hover:scale-110 motion-reduce:transform-none"
              />
            ) : null}
            <span className="absolute inset-0 flex items-center justify-center p-3">
              <span className="heading-page bg-paper/80 px-4 py-2 text-center text-[19px] sm:text-[22px]">
                {c.title}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Split({ s, media, first }: Props<"split">) {
  const img = s.imageId ? media.get(s.imageId) : undefined;
  const third = s.imageWidth === "third";
  return (
    <section className={cn(TONE[s.tone], s.overlap ? "pb-[8%]" : pad)}>
      <div
        className={cn(
          wrap,
          "grid items-start gap-x-[30px] gap-y-8",
          img && (third ? "md:grid-cols-3" : "md:grid-cols-2"),
        )}
      >
        {img ? (
          <div
            className={cn(
              "relative mx-auto w-full max-w-md",
              s.imageSide === "right" && "md:order-2",
              s.overlap && "-mt-[50px] md:-mt-[80px]",
            )}
          >
            <Img
              m={img}
              sizes={third ? "(min-width: 768px) 350px, 90vw" : "(min-width: 768px) 535px, 90vw"}
              className="photo-frame h-auto w-full"
            />
          </div>
        ) : null}
        <div className={cn(img && third && "md:col-span-2", img ? "md:py-[4%]" : "mx-auto max-w-3xl")}>
          {s.heading ? (
            <Heading first={first} className="mb-5">
              {s.heading}
            </Heading>
          ) : null}
          <RichText text={s.body} />
          {s.buttonLabel ? (
            <div className="mt-[30px]">
              <Btn href={s.buttonHref} label={s.buttonLabel} />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

async function Testimonials({ s }: Props<"testimonials">) {
  let items = s.source === "manual" ? s.items.map((i) => ({ ...i, rating: 0 })) : [];
  if (s.source === "reviews") {
    const limit = s.limit;
    const rows = await cached(`sections:testimonials:${limit}`, ["reviews", "products"], 60_000, () =>
      getDb()
        .select({ r: schema.reviews, product: schema.products.title })
        .from(schema.reviews)
        .innerJoin(schema.products, eq(schema.products.id, schema.reviews.productId))
        .where(and(eq(schema.reviews.status, "approved"), gte(schema.reviews.rating, 4)))
        .orderBy(desc(schema.reviews.createdAt))
        .limit(limit),
    );
    items = rows.map(({ r, product }) => ({
      quote: r.body,
      name: r.name,
      detail: product,
      rating: r.rating,
    }));
  }
  if (!items.length) return null;
  return (
    <section className={cn(wrap, pad)}>
      {s.heading ? <Heading className="mb-10 text-center">{s.heading}</Heading> : null}
      <div
        className={cn(
          "mx-auto grid gap-5",
          items.length === 1
            ? "max-w-xl"
            : items.length === 2
              ? "max-w-4xl md:grid-cols-2"
              : "md:grid-cols-3",
        )}
      >
        {items.map((t, i) => (
          <figure key={i} className="flex flex-col bg-mist p-7 text-center">
            {t.rating ? <Stars value={t.rating} /> : null}
            <blockquote className="mt-4 flex-1 text-[16px] italic">
              {t.quote.length > 320 ? `${t.quote.slice(0, 317)}...` : t.quote}
            </blockquote>
            <figcaption className="mt-6 text-[14px]">
              <span className="font-medium">{t.name}</span>
              {t.detail ? <span className="text-muted"> · {t.detail}</span> : null}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

/** The trust bar is shown along the top of the footer on every page (src/store/footer.tsx). */
function TrustBar(_: Props<"trust_bar">) {
  return null;
}

function Text({ s, first }: Props<"rich_text">) {
  return (
    <section className={cn("store-wrap", pad)}>
      <div className={cn("mx-auto", s.width === "narrow" && "max-w-3xl")}>
        {s.heading ? (
          <Heading first={first} className="mb-6 text-center">
            {s.heading}
          </Heading>
        ) : null}
        <RichText text={s.body} />
      </div>
    </section>
  );
}

export async function FaqList({
  heading,
  group,
  first,
}: {
  heading: string;
  group?: string;
  first?: boolean;
}) {
  const faqs = await listFaqs(getDb(), { publishedOnly: true, group: group || undefined });
  if (!faqs.length) return null;
  const groups = groupFaqs(faqs);
  return (
    <section className={cn("store-wrap", pad)}>
      <div className="mx-auto max-w-3xl">
        {heading ? (
          <Heading first={first} className="mb-8 text-center">
            {heading}
          </Heading>
        ) : null}
        <div className="space-y-10">
          {groups.map((g) => (
            <div key={g.group}>
              {groups.length > 1 ? <h3 className="heading-small mb-3 text-gold-deep">{g.group}</h3> : null}
              <div className="divide-y divide-line border-y border-line">
                {g.items.map((f) => (
                  <details key={f.id} className="group py-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] [&::-webkit-details-marker]:hidden">
                      {f.question}
                      <span
                        className="text-xl leading-none text-muted transition group-open:rotate-45"
                        aria-hidden
                      >
                        +
                      </span>
                    </summary>
                    <RichText text={f.answer} className="mt-3" />
                  </details>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Faq({ s, first }: Props<"faq">) {
  return <FaqList heading={s.heading} group={s.group} first={first} />;
}

export async function ContactBlock({ s }: { s: SectionSettings<"contact"> }) {
  const [p, studio] = await Promise.all([
    getSetting(getDb(), "store.profile"),
    getSetting(getDb(), "fulfilment.studio"),
  ]);
  const wa = p.whatsappNumber.replace(/[^\d]/g, "");
  const rows = [
    s.showPhone && p.supportPhone
      ? { icon: Phone, label: p.supportPhone, href: `tel:${p.supportPhone.replace(/\s/g, "")}` }
      : null,
    s.showEmail && p.supportEmail
      ? { icon: Mail, label: p.supportEmail, href: `mailto:${p.supportEmail}` }
      : null,
    s.showWhatsApp && wa ? { icon: MessageCircle, label: "WhatsApp", href: `https://wa.me/${wa}` } : null,
    s.showArea && studio.area ? { icon: MapPin, label: studio.area, href: "" } : null,
  ].filter((r) => r !== null);
  return (
    <section className={cn(wrap, pad)}>
      <div className="mx-auto max-w-3xl bg-mist p-10 text-center">
        {s.heading ? <Heading>{s.heading}</Heading> : null}
        {s.body ? <p className="mt-3 whitespace-pre-line">{s.body}</p> : null}
        {rows.length ? (
          <ul className="mt-6 flex flex-wrap justify-center gap-x-8 gap-y-2">
            {rows.map((r) => (
              <li key={r.label} className="flex items-center gap-2">
                <r.icon size={16} strokeWidth={1.4} className="text-gold-deep" aria-hidden />
                {r.href ? (
                  <SmartLink href={r.href} className="hover:text-gold-deep">
                    {r.label}
                  </SmartLink>
                ) : (
                  r.label
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

function Contact({ s }: Props<"contact">) {
  return <ContactBlock s={s} />;
}

// biome-ignore lint/suspicious/noExplicitAny: each renderer receives its own section's parsed settings
const RENDERERS: Record<SectionType, (p: Props<any>) => ReactNode | Promise<ReactNode>> = {
  slider: Slider,
  statement: Statement,
  banner: Banner,
  tiles: Tiles,
  gallery: Gallery,
  buttons: Buttons,
  product_grid: Products,
  collection_grid: Collections,
  split: Split,
  testimonials: Testimonials,
  trust_bar: TrustBar,
  rich_text: Text,
  faq: Faq,
  contact: Contact,
};

/** Render a page's sections. Settings were validated on save; defaults fill anything added since. */
export async function Sections({ sections }: { sections: PageSection[] }) {
  const visible = sections.filter((s) => !s.hidden && s.type in SECTIONS);
  const ids = sectionMediaIds(visible);
  const rows = ids.length
    ? await cached(`sections:media:${[...ids].sort().join(",")}`, ["media"], 60_000, () =>
        getDb().select().from(schema.media).where(inArray(schema.media.id, ids)),
      )
    : [];
  const media: Media = new Map(
    rows.map((m) => [m.id, { id: m.id, widths: m.widths, width: m.width, height: m.height, alt: m.alt }]),
  );
  // The first section with words in it carries the page's main heading.
  const main = visible.findIndex((x) => !["slider", "trust_bar", "tiles", "buttons"].includes(x.type));
  return (
    <div>
      {visible.map((sec, i) => {
        const type = sec.type as SectionType;
        const Render = RENDERERS[type];
        const settings = { ...SECTIONS[type].defaults, ...sec.settings };
        return (
          <div key={sec.id} data-section={type}>
            <Render s={settings} media={media} first={i === main || (i === 0 && type === "slider")} />
          </div>
        );
      })}
    </div>
  );
}
