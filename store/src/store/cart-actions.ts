"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { CartSelections } from "@/db/schema/commerce";
import { recordEvent } from "@/server/analytics/events";
import { readCartId, writeCartId } from "@/server/cart/cookie";
import { addToCart, applyCouponCode, ensureCart, updateLineQuantity } from "@/server/cart/service";
import { limitStore, runStore, type StoreState } from "./action";

/** The product page posts the choices as one JSON field. addToCart checks every part of it. */
function parseSelections(raw: string): CartSelections {
  try {
    const v: unknown = JSON.parse(raw || "{}");
    return v && typeof v === "object" ? (v as CartSelections) : {};
  } catch {
    return {};
  }
}

export async function addToCartAction(_: StoreState, form: FormData): Promise<StoreState> {
  const blocked = await limitStore("addToCart");
  if (blocked) return blocked;
  const selections = parseSelections(String(form.get("selections") ?? ""));
  const result = await runStore(async (tx) => {
    const cartId = await ensureCart(tx, await readCartId());
    await addToCart(tx, cartId, {
      variantId: String(form.get("variantId") ?? ""),
      quantity: Number(form.get("quantity") ?? 1),
      selections,
    });
    await writeCartId(cartId);
    return "Added to your bag";
  });
  if (result.ok) {
    // Analytics is written after the answer has gone back, so the shopper never waits for it.
    const productId = String(form.get("productId") ?? "") || undefined;
    after(() => recordEvent("add_to_cart", { productId }));
    revalidatePath("/", "layout");
  }
  return result;
}

export async function updateLineAction(lineId: string, _: StoreState, form: FormData): Promise<StoreState> {
  const cartId = await readCartId();
  if (!cartId) return { ok: false, message: "Your bag has expired." };
  const result = await runStore(async (tx) => {
    await updateLineQuantity(tx, cartId, lineId, form.get("remove") ? 0 : Number(form.get("quantity")));
    return "Bag updated";
  });
  revalidatePath("/", "layout");
  return result;
}

export async function applyCouponAction(_: StoreState, form: FormData): Promise<StoreState> {
  const cartId = await readCartId();
  if (!cartId) return { ok: false, message: "Add something to your bag first." };
  const blocked = await limitStore("applyCoupon");
  if (blocked) return blocked;
  const result = await runStore((tx) =>
    applyCouponCode(tx, cartId, form.get("remove") ? "" : String(form.get("code") ?? "")),
  );
  revalidatePath("/cart");
  revalidatePath("/checkout");
  return result;
}
