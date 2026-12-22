"use client";

import Link from "next/link";
import { type ReactNode, useActionState, useEffect, useMemo, useState } from "react";
import type { CartSelection, CartSelections } from "@/db/schema/commerce";
import { type ProductOptionSet, resolveSelections } from "@/server/catalog/selections";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { formatMoney } from "@/ui/format";
import { type MediaRef, mediaSrc, mediaSrcSet } from "@/ui/media";
import { idleStore, type StoreState } from "./action-state";
import { useBag } from "./bag-context";
import { addToCartAction } from "./cart-actions";
import { OptionSetInput } from "./option-set-input";
import { Stepper } from "./stepper";

export interface PanelVariant {
  id: string;
  title: string;
  options: Record<string, string>;
  priceCents: number;
  compareAtCents: number | null;
  stock: { tone: "ok" | "low" | "out" | "lead"; text: string };
  /** null when not limited. */
  available: number | null;
}

export interface PanelProps {
  productId: string;
  title: string;
  subtitle: string;
  options: { name: string; values: string[] }[];
  variants: PanelVariant[];
  optionSets: ProductOptionSet[];
  images: { id: string; optionValue: string | null; media: MediaRef }[];
  priceBreaks: { minQty: number; unitPriceCents: number }[];
  minQuantity: number;
  maxQuantity: number;
  /** "Order at least 5 days ahead" and the like. */
  notes: string[];
  description?: ReactNode;
  /** Save-for-later control, rendered beside the add to bag button. */
  wishlist?: ReactNode;
}

export function PurchasePanel(p: PanelProps) {
  const first = p.variants.find((v) => v.stock.tone !== "out") ?? p.variants[0];
  const [selected, setSelected] = useState<Record<string, string>>(first?.options ?? {});
  const [qty, setQty] = useState(p.minQuantity);
  const [selections, setSelections] = useState<CartSelections>({});
  const [tried, setTried] = useState(false);
  const bag = useBag();
  // The badge counts up as soon as the button is pressed; if the server refuses, it falls back.
  const [state, action, pending] = useActionState(async (prev: StoreState, form: FormData) => {
    bag.bump(Number(form.get("quantity")) || 1);
    return addToCartAction(prev, form);
  }, idleStore);
  useEffect(() => {
    if (state.ok) setTried(false);
  }, [state]);

  const variant = useMemo(
    () =>
      p.variants.find((v) => p.options.every((o) => v.options[o.name] === selected[o.name])) ??
      (p.options.length ? undefined : p.variants[0]),
    [p.variants, p.options, selected],
  );
  const optionImages = p.images.filter(
    (i) => i.optionValue && Object.values(selected).includes(i.optionValue),
  );
  const gallery = optionImages.length
    ? [...optionImages, ...p.images.filter((i) => !i.optionValue)]
    : p.images;
  const [active, setActive] = useState(0);
  const main = gallery[Math.min(active, gallery.length - 1)];

  const breakPrice = p.priceBreaks.filter((b) => qty >= b.minQty).sort((a, b) => b.minQty - a.minQty)[0];
  const base = variant
    ? Math.min(variant.priceCents, breakPrice?.unitPriceCents ?? Number.POSITIVE_INFINITY)
    : 0;
  // The same function decides the charge on the server, so what is shown here is what is paid.
  const chosen = resolveSelections(p.optionSets, selections, {
    variantId: variant?.id ?? "",
    variantPriceCents: variant?.priceCents ?? 0,
    quantity: qty,
  });
  const total = (base + chosen.eachCents) * qty + chosen.onceCents;
  const problems = { ...(tried ? chosen.problems : {}), ...(state.ok ? {} : state.fieldErrors) };
  const incomplete = Object.keys(chosen.problems);
  const maxQty = Math.max(p.minQuantity, Math.min(p.maxQuantity, variant?.available ?? p.maxQuantity));
  const soldOut = !variant || variant.stock.tone === "out";

  const valueState = (name: string, value: string) => {
    const match = p.variants.filter(
      (v) =>
        v.options[name] === value &&
        p.options.every((o) => o.name === name || v.options[o.name] === selected[o.name]),
    );
    if (!match.length) return "none";
    return match.every((v) => v.stock.tone === "out") ? "out" : "ok";
  };
  /** The price beside a size, when the size alone decides it. */
  const valuePrice = (name: string, value: string) =>
    p.options.length === 1 ? p.variants.find((v) => v.options[name] === value)?.priceCents : undefined;

  return (
    <div className="grid grid-cols-1 gap-10 md:grid-cols-[44fr_52fr] md:gap-[4%]">
      <div className="md:sticky md:top-28 md:self-start">
        {main ? (
          // biome-ignore lint/performance/noImgElement: served pre-sized from /media
          <img
            key={main.id}
            src={mediaSrc(main.media, 960)}
            srcSet={mediaSrcSet(main.media)}
            sizes="(min-width: 1100px) 480px, (min-width: 768px) 44vw, 100vw"
            width={main.media.width}
            height={main.media.height}
            alt={main.media.alt || p.title}
            className="h-auto w-full bg-mist"
          />
        ) : (
          <div className="flex aspect-[4/5] items-center justify-center bg-mist p-6 text-center heading-section text-gold italic">
            {p.title}
          </div>
        )}
        {gallery.length > 1 ? (
          <div className="mt-3 grid grid-cols-5 gap-2">
            {gallery.map((g, i) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setActive(i)}
                className={cn(
                  "aspect-square overflow-hidden border",
                  i === active ? "border-gold" : "border-transparent",
                )}
                aria-label={`Photo ${i + 1}`}
                aria-current={i === active}
              >
                {/* biome-ignore lint/performance/noImgElement: thumbnail */}
                <img src={mediaSrc(g.media, 320)} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <form
        action={action}
        className="space-y-7"
        onSubmit={(e) => {
          if (!incomplete.length) return;
          e.preventDefault();
          setTried(true);
          document
            .querySelector(`[data-option-set="${incomplete[0]}"]`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
      >
        <input type="hidden" name="productId" value={p.productId} />
        <input type="hidden" name="variantId" value={variant?.id ?? ""} />
        <input type="hidden" name="quantity" value={qty} />
        <input type="hidden" name="selections" value={JSON.stringify(selections)} />
        <div>
          <h1 className="heading-page">{p.title}</h1>
          {p.subtitle ? <p className="mt-2 text-[15px] text-muted">{p.subtitle}</p> : null}
          <p className="mt-4 text-[18px]">
            {variant ? formatMoney(base) : "Choose a size"}
            {variant && base < variant.priceCents ? (
              <s className="ml-2 text-[15px] text-muted">{formatMoney(variant.priceCents)}</s>
            ) : null}
            {variant?.compareAtCents && variant.compareAtCents > base && base === variant.priceCents ? (
              <s className="ml-2 text-[15px] text-muted">{formatMoney(variant.compareAtCents)}</s>
            ) : null}
            {p.minQuantity > 1 ? <span className="text-[14px] text-muted"> each</span> : null}
          </p>
        </div>

        {p.description}

        {p.options.map((o) => (
          <fieldset key={o.name}>
            <legend className="mb-3 text-[14px]">{o.name}</legend>
            <div className="grid gap-2">
              {o.values.map((val) => {
                const s = valueState(o.name, val);
                const on = selected[o.name] === val;
                const price = valuePrice(o.name, val);
                return (
                  <label
                    key={val}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 border px-4 py-3 text-[14px] leading-snug transition has-[:focus-visible]:outline-2",
                      on ? "border-gold bg-mist" : "border-line hover:border-gold",
                      s === "none" && "cursor-not-allowed opacity-30",
                    )}
                  >
                    <input
                      type="radio"
                      name={`ui.size.${o.name}`}
                      checked={on}
                      disabled={s === "none"}
                      onChange={() => {
                        setSelected({ ...selected, [o.name]: val });
                        setActive(0);
                      }}
                      className="h-4 w-4 shrink-0 accent-gold"
                    />
                    <span className="flex-1">{val}</span>
                    {s === "out" ? (
                      <span className="text-muted">Sold out</span>
                    ) : price !== undefined ? (
                      <span className="whitespace-nowrap">{formatMoney(price)}</span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}

        {p.optionSets.map((set) => (
          <OptionSetInput
            key={set.id}
            set={set}
            variantId={variant?.id ?? ""}
            value={selections[set.id] ?? {}}
            onChange={(v: CartSelection) => setSelections({ ...selections, [set.id]: v })}
            error={problems[set.id]}
          />
        ))}

        {p.priceBreaks.length ? (
          <ul className="space-y-1 bg-mist p-4 text-[14px]">
            {p.priceBreaks.map((b) => (
              <li key={b.minQty} className={cn(breakPrice?.minQty === b.minQty && "text-gold-deep")}>
                {b.minQty} or more: {formatMoney(b.unitPriceCents)} each
              </li>
            ))}
          </ul>
        ) : null}

        <div className="space-y-4 border-t border-line pt-6">
          <ul className="space-y-1 text-[13px] text-ink-soft">
            {variant && variant.stock.tone !== "lead" && variant.stock.tone !== "ok" ? (
              <li className={variant.stock.tone === "out" ? "text-danger" : "text-warning"}>
                {variant.stock.text}
              </li>
            ) : null}
            {p.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {chosen.eachCents || chosen.onceCents || qty > 1 ? (
            <p className="flex justify-between text-[15px]" aria-live="polite">
              <span>Total</span>
              <span>{formatMoney(total)}</span>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Stepper value={qty} onChange={setQty} min={p.minQuantity} max={maxQty} label="items" />
            <button
              type="submit"
              disabled={pending || soldOut}
              className={buttonClass("brand", "lg", "min-w-44 flex-1")}
            >
              {pending ? "Adding..." : soldOut ? "Sold out" : "Add to bag"}
            </button>
            {p.wishlist}
          </div>
          <div aria-live="polite">
            {tried && incomplete.length ? (
              <p className="text-[14px] text-danger">Please complete the choices marked above.</p>
            ) : state.message ? (
              <p className={cn("text-[14px]", state.ok ? "text-success" : "text-danger")}>
                {state.message}
                {state.ok ? (
                  <>
                    {" "}
                    <Link href="/cart" className="text-ink underline">
                      View bag
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        </div>
      </form>
    </div>
  );
}
