import Link from "next/link";
import type { SortKey } from "@/server/catalog/queries";
import { cn } from "@/ui/cn";

export const SORTS: { key: SortKey; label: string }[] = [
  { key: "featured", label: "Featured" },
  { key: "newest", label: "Newest" },
  { key: "price_asc", label: "Price, low to high" },
  { key: "price_desc", label: "Price, high to low" },
];

export function parseSort(v: string | undefined): SortKey {
  return SORTS.find((s) => s.key === v)?.key ?? "featured";
}

/** Plain links so sorting works without JavaScript and every view has its own address. */
export function FilterBar({
  base,
  params,
  count,
}: {
  base: string;
  params: Record<string, string | undefined>;
  count: number;
}) {
  const sort = parseSort(params.sort);
  return (
    <div className="ui mb-10 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] leading-normal">
      <span className="text-muted">
        {count} {count === 1 ? "product" : "products"}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-muted">Sort</span>
        {SORTS.map((s) => (
          <Link
            key={s.key}
            href={s.key === "featured" ? base : `${base}?sort=${s.key}`}
            className={cn(
              "py-1 transition",
              sort === s.key ? "underline underline-offset-4" : "hover:text-gold-deep",
            )}
            aria-current={sort === s.key ? "true" : undefined}
          >
            {s.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** The collections as a line of links, to move between kinds of products. */
export function CollectionNav({
  collections,
  current,
}: {
  collections: { slug: string; title: string }[];
  current?: string;
}) {
  if (!collections.length) return null;
  const item = (href: string, label: string, on: boolean) => (
    <li key={href}>
      <Link
        href={href}
        aria-current={on ? "page" : undefined}
        className={cn(
          "heading-small !text-[12px] hover:text-gold-deep",
          on && "text-gold-deep underline underline-offset-8",
        )}
      >
        {label}
      </Link>
    </li>
  );
  return (
    <nav aria-label="Collections" className="mb-8 border-y border-line py-4">
      <ul className="flex flex-wrap justify-center gap-x-7 gap-y-2">
        {item("/shop", "All", !current)}
        {collections.map((c) => item(`/collections/${c.slug}`, c.title, c.slug === current))}
      </ul>
    </nav>
  );
}
