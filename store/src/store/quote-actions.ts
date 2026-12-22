"use server";

import { getDb } from "@/db/client";
import { PAYMENT_METHODS, type PaymentMethod } from "@/db/schema/commerce";
import { isUserError } from "@/server/errors";
import { once, submissionKey } from "@/server/idempotency";
import { logger } from "@/server/logger";
import { orderPath } from "@/server/orders/context";
import { orderByToken } from "@/server/orders/create";
import { startPayment } from "@/server/payments/start";
import { chooseQuotePayment, submitQuoteRequest } from "@/server/quotes/service";
import { limitStore, runStore, type StoreState } from "./action";

const f = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

export async function requestQuoteAction(_: StoreState, form: FormData): Promise<StoreState> {
  // Bots fill every field; people never see this one.
  if (f(form, "website")) return { ok: true, message: "Thank you. We will be in touch.", at: Date.now() };
  const blocked = await limitStore("requestQuote");
  if (blocked) return blocked;
  return runStore(async (tx) => {
    const q = await submitQuoteRequest(tx, {
      name: f(form, "name"),
      email: f(form, "email"),
      phone: f(form, "phone"),
      occasion: f(form, "occasion"),
      guests: f(form, "guests") || null,
      venue: f(form, "venue"),
      details: f(form, "details"),
      neededBy: f(form, "neededBy"),
      photoIds: f(form, "photoIds").split(",").filter(Boolean),
    });
    return { ok: true, message: q.number };
  });
}

/** The customer chooses how to pay a quote sent to them. */
export async function payQuoteAction(
  number: string,
  token: string,
  _: StoreState,
  form: FormData,
): Promise<StoreState> {
  const method = f(form, "method") as PaymentMethod;
  if (!PAYMENT_METHODS.includes(method)) return { ok: false, message: "Choose how to pay." };
  const blocked = await limitStore("retryPayment");
  if (blocked) return blocked;
  const key = submissionKey(form);
  return once(getDb(), key && `quote:${number}:${key}`, () => payQuote(number, token, method));
}

async function payQuote(number: string, token: string, method: PaymentMethod): Promise<StoreState> {
  const db = getDb();
  const o = await orderByToken(db, number, token);
  if (!o) return { ok: false, message: "This quote was not found." };
  try {
    const kind = await db.transaction((tx) => chooseQuotePayment(tx, o.id, method));
    if (kind === "eft") return { ok: true, message: "", redirect: orderPath(o), at: Date.now() };
    const url = await startPayment(db, {
      orderId: o.id,
      number: o.number,
      accessToken: o.accessToken,
      totalCents: o.totalCents,
      paymentMethod: method,
    });
    return { ok: true, message: "", redirect: url, at: Date.now() };
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message, at: Date.now() };
    logger.error({ err, orderId: o.id }, "quote payment failed to start");
    return {
      ok: false,
      message: "The payment page did not open. Please try again in a minute.",
      at: Date.now(),
    };
  }
}
