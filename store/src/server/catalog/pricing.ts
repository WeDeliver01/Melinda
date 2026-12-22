/** Pure pricing helpers shared by the product page, cart and checkout. All amounts in cents. */

export interface PriceBreak {
  minQty: number;
  unitPriceCents: number;
}

/**
 * Unit price for a variant when `productQuantity` units of the same product are in the cart,
 * across sizes. A break never raises a price: the lower of the two is charged.
 */
export function unitPriceWithBreaks(
  variantPriceCents: number,
  breaks: PriceBreak[],
  productQuantity: number,
): number {
  const applicable = breaks.filter((b) => productQuantity >= b.minQty).sort((a, b) => b.minQty - a.minQty)[0];
  return applicable ? Math.min(variantPriceCents, applicable.unitPriceCents) : variantPriceCents;
}

export type StockMode = "tracked" | "made_to_order" | "untracked";

export interface StockInfo {
  stockMode: StockMode;
  onHand: number;
  reserved: number;
}

export function availableQuantity(v: StockInfo): number {
  if (v.stockMode !== "tracked") return Number.POSITIVE_INFINITY;
  return Math.max(0, v.onHand - v.reserved);
}

export function stockMessage(
  v: StockInfo,
  lowThreshold = 5,
): { tone: "ok" | "low" | "out" | "lead"; text: string } {
  if (v.stockMode === "made_to_order") return { tone: "lead", text: "Baked to order" };
  if (v.stockMode === "untracked") return { tone: "ok", text: "In stock" };
  const a = availableQuantity(v);
  if (a <= 0) return { tone: "out", text: "Sold out" };
  if (a <= lowThreshold) return { tone: "low", text: `Only ${a} left` };
  return { tone: "ok", text: "In stock" };
}
