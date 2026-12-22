import { Search, User } from "lucide-react";
import type { ReactNode } from "react";
import { FastLink } from "@/ui/fast-link";
import { BagLink, BagText } from "./bag-context";
import { MobileMenu } from "./mobile-menu";

export interface NavLink {
  href: string;
  label: string;
}

const icon = "flex h-10 w-10 items-center justify-center hover:text-gold-deep";

function NavItems({ links }: { links: NavLink[] }) {
  return links.map((l) => (
    <li key={`${l.href}${l.label}`}>
      <FastLink
        href={l.href}
        className="block px-2 py-3 text-[16px] tracking-[3px] whitespace-nowrap text-[#686868] lowercase italic transition hover:text-gold-deep"
      >
        {/* "FAQ" keeps its capitals, as on the original. */}
        {l.label === l.label.toUpperCase() ? <span className="uppercase">{l.label}</span> : l.label}
        {l.href === "/cart" ? <BagText /> : null}
      </FastLink>
    </li>
  ));
}

/** One centred line with the logo in the middle of the links, as on the original site. */
export function StoreHeader({
  name,
  links,
  announcement,
  logo,
}: {
  name: string;
  links: NavLink[];
  announcement?: ReactNode;
  logo?: { src: string; height: number; width: number } | null;
}) {
  const half = Math.ceil(links.length / 2);
  const mark = (height: number) =>
    logo ? (
      // biome-ignore lint/performance/noImgElement: served pre-sized from /media
      <img
        src={logo.src}
        alt={name}
        height={logo.height}
        width={logo.width}
        style={{ height: Math.min(height, logo.height), width: "auto" }}
      />
    ) : (
      <span className="heading-page whitespace-nowrap">{name}</span>
    );
  return (
    <>
      {announcement}
      <header className="sticky top-0 z-40 bg-paper lg:relative">
        <div className="flex items-center justify-between px-3 py-2 lg:hidden">
          <MobileMenu>
            <nav
              className="absolute inset-x-0 top-full border-y border-line bg-paper py-4 text-center shadow-lg"
              aria-label="Main"
            >
              <ul>
                <NavItems
                  links={[
                    ...links,
                    { href: "/search", label: "Search" },
                    { href: "/account", label: "Your account" },
                  ]}
                />
              </ul>
            </nav>
          </MobileMenu>
          <FastLink href="/">{mark(72)}</FastLink>
          <BagLink />
        </div>

        <div className="hidden lg:block">
          <div className="absolute top-3 right-4 flex text-ink">
            <FastLink href="/search" className={icon} aria-label="Search">
              <Search size={18} strokeWidth={1.4} />
            </FastLink>
            <FastLink href="/account" className={icon} aria-label="Your account">
              <User size={18} strokeWidth={1.4} />
            </FastLink>
            <BagLink />
          </div>
          <nav
            className="mx-auto grid max-w-[1240px] grid-cols-[1fr_auto_1fr] items-center px-4 py-[30px]"
            aria-label="Main"
          >
            <ul className="flex justify-end">
              <NavItems links={links.slice(0, half)} />
            </ul>
            <FastLink href="/" className="px-8 xl:px-10">
              {mark(200)}
            </FastLink>
            <ul className="flex justify-start">
              <NavItems links={links.slice(half)} />
            </ul>
          </nav>
        </div>
      </header>
    </>
  );
}
