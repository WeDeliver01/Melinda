import { Mail } from "lucide-react";
import { cn } from "@/ui/cn";
import { FastLink } from "@/ui/fast-link";
import type { NavLink } from "./header";
import { TRUST_ICON_COMPONENTS, type TrustPoint } from "./trust";

function Links({ label, links }: { label: string; links: NavLink[] }) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap justify-center gap-x-6 gap-y-1">
        {links.map((l) => (
          <li key={`${l.href}${l.label}`}>
            <FastLink href={l.href} className="text-[15px] hover:text-gold-deep">
              {l.label}
            </FastLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const Instagram = () => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    aria-hidden="true"
  >
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4.2" />
    <circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);
const Facebook = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
    <path d="M13.6 21v-8h2.7l.4-3.1h-3.1V7.9c0-.9.3-1.5 1.6-1.5h1.6V3.6c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v2.3H7.6V13h2.8v8z" />
  </svg>
);

/** Three centred columns on sage with a hairline above, as on the original site. */
export function StoreFooter({
  name,
  tagline,
  email,
  phone,
  instagram,
  facebook,
  mark,
  shopLinks,
  infoLinks,
  trust,
}: {
  name: string;
  tagline: string;
  email: string;
  phone: string;
  instagram: string;
  facebook: string;
  /** The round logo, shown in the middle. */
  mark: string | null;
  shopLinks: NavLink[];
  infoLinks: NavLink[];
  /** From the home page's Trust bar section in Design. */
  trust: TrustPoint[];
}) {
  const social = "flex h-10 w-10 items-center justify-center hover:text-gold-deep";
  return (
    <footer className="mt-20 border-t border-[#b49778] bg-mist">
      {trust.length ? (
        <ul
          className={cn(
            "store-wrap grid grid-cols-1 gap-6 border-b border-line py-8 text-center",
            trust.length === 2 && "sm:grid-cols-2",
            trust.length === 3 && "sm:grid-cols-3",
            trust.length >= 4 && "sm:grid-cols-2 lg:grid-cols-4",
          )}
        >
          {trust.map((t) => {
            const Icon = TRUST_ICON_COMPONENTS[t.icon] ?? TRUST_ICON_COMPONENTS.heart;
            return (
              <li key={t.title}>
                <Icon size={22} strokeWidth={1.2} className="mx-auto mb-2 text-gold-deep" aria-hidden />
                <p className="heading-small !text-[13px]">{t.title}</p>
                {t.text ? <p className="text-[15px]">{t.text}</p> : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="store-wrap grid grid-cols-1 items-center gap-10 pt-[4%] pb-8 text-center md:grid-cols-3">
        <div className="heading-small space-y-1">
          {phone ? (
            <p>
              <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="hover:text-gold-deep">
                {phone}
              </a>
            </p>
          ) : null}
          {email ? (
            <p>
              <a
                href={`mailto:${email}`}
                className="text-[13px] !tracking-[0.12em] break-all hover:text-gold-deep"
              >
                {email}
              </a>
            </p>
          ) : null}
          <div className="flex justify-center pt-2">
            {instagram ? (
              <a
                href={instagram}
                className={social}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
              >
                <Instagram />
              </a>
            ) : null}
            {facebook ? (
              <a
                href={facebook}
                className={social}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Facebook"
              >
                <Facebook />
              </a>
            ) : null}
            {email ? (
              <a href={`mailto:${email}`} className={social} aria-label="Email">
                <Mail size={21} strokeWidth={1.6} />
              </a>
            ) : null}
          </div>
        </div>
        <div>
          {mark ? (
            // biome-ignore lint/performance/noImgElement: served pre-sized from /media
            <img
              src={mark}
              alt=""
              width={200}
              height={200}
              loading="lazy"
              className="mx-auto h-[200px] w-[200px] object-contain"
            />
          ) : (
            <p className="heading-page">{name}</p>
          )}
        </div>
        <div className="heading-small space-y-3">
          <p>Copyright {new Date().getFullYear()}</p>
          {tagline ? <p className="text-[13px] !tracking-[0.12em]">{tagline}</p> : null}
        </div>
      </div>

      <div className="store-wrap space-y-3 border-t border-line py-6">
        <Links label="Shop" links={shopLinks} />
        <Links label="Help" links={infoLinks} />
      </div>
    </footer>
  );
}
