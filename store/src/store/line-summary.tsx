import type { OrderSelection } from "@/db/schema/commerce";
import { formatMoney } from "@/ui/format";

/** The customer's choices on a line, as shown in the bag, checkout, order page and admin. */
export function LineDetails({
  variantTitle,
  selections,
  photoHref,
}: {
  variantTitle: string;
  selections: OrderSelection[];
  /** Admin only: customers cannot open uploaded photos again. */
  photoHref?: (id: string) => string;
}) {
  return (
    <div className="space-y-0.5 text-[13px] leading-relaxed text-muted">
      {variantTitle && variantTitle !== "Default" ? <p>{variantTitle}</p> : null}
      {selections.map((s) => (
        <p key={s.label} className="whitespace-pre-line">
          {s.label}: <span className="text-ink-soft">{s.value}</span>
          {s.amountCents ? ` (+${formatMoney(s.amountCents)})` : ""}
          {photoHref && s.files?.length
            ? s.files.map((f, i) => (
                <a key={f} href={photoHref(f)} target="_blank" rel="noreferrer" className="ml-2 underline">
                  Photo {i + 1}
                </a>
              ))
            : null}
        </p>
      ))}
    </div>
  );
}
