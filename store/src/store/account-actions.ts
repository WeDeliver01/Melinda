"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { env } from "@/env";
import { cleanEmail, issueSignInLink, redeemCode, redeemToken } from "@/server/auth/accounts";
import { signOut, startSession } from "@/server/auth/session";
import { clearCartCookie, readCartId, writeCartId } from "@/server/cart/cookie";
import { eraseCustomer } from "@/server/customers/privacy";
import {
  deleteAddress,
  reorder,
  saveAddress,
  toggleWishlist,
  updateProfile,
} from "@/server/customers/service";
import { finishSignIn, getCustomer, safeNext } from "@/server/customers/session";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { sendEmailNow } from "@/server/notifications/email";
import { enforceLimit, hitLimit, tooManyMessage } from "@/server/rate-limit";
import { clientIp } from "@/server/request-ip";
import { runStore, type StoreState } from "./action";

const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const signedOut: StoreState = { ok: false, message: "Please sign in again.", redirect: "/account/login" };

const TROUBLE = "Something went wrong on our side. Please try again.";
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 200;

/** Email a one-time link and code. The answer is the same whether or not the address has an account. */
export async function requestSignInAction(rawEmail: string, next: string): Promise<StoreState> {
  const email = cleanEmail(String(rawEmail ?? ""));
  if (!isEmail(email)) return { ok: false, message: "Enter a valid email address." };
  const db = getDb();
  try {
    await enforceLimit("sendSignInLink");
    const perEmail = await hitLimit(db, "sendSignInLink", `email:${email}`);
    if (!perEmail.ok) return { ok: false, message: tooManyMessage(perEmail.retryAfterSeconds) };
    const { token, code, minutes } = await issueSignInLink(db, email);
    const url = `${env().APP_URL}/account/link/${token}?next=${encodeURIComponent(safeNext(next))}`;
    // Sent now rather than queued: the customer is waiting, and the link never sits in the job table.
    await sendEmailNow(db, "customer_sign_in", email, {
      signInUrl: url,
      signInCode: code,
      minutes: String(minutes),
    });
    return { ok: true, message: "" };
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "sending a sign-in link failed");
    return { ok: false, message: "We could not send the email. Please try again shortly." };
  }
}

async function completeSignIn(userId: string, email: string, next: string): Promise<StoreState> {
  await startSession(userId, "email");
  await finishSignIn({ userId, email });
  return { ok: true, message: "", redirect: safeNext(next) };
}

export async function signInWithCodeAction(
  rawEmail: string,
  code: string,
  next: string,
): Promise<StoreState> {
  const email = cleanEmail(String(rawEmail ?? ""));
  try {
    await enforceLimit("useSignInCode");
    const userId = await redeemCode(getDb(), email, String(code ?? "").slice(0, 20));
    if (!userId) return { ok: false, message: "That code is not right or has expired." };
    return await completeSignIn(userId, email, next);
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "signing in with a code failed");
    return { ok: false, message: TROUBLE };
  }
}

/** The button on the page the emailed link opens. A button, because mail scanners open links. */
export async function signInWithLinkAction(token: string, next: string): Promise<StoreState> {
  try {
    await enforceLimit("useSignInCode");
    const user = await redeemToken(getDb(), String(token ?? ""));
    if (!user)
      return {
        ok: false,
        message: "That link has expired or was already used.",
        redirect: "/account/login?error=link",
      };
    return await completeSignIn(user.id, user.email, next);
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "signing in with a link failed");
    return { ok: false, message: TROUBLE };
  }
}

export async function signOutAction(): Promise<void> {
  await signOut();
  // The bag belongs to the account now; a shared computer should not keep showing it.
  await clearCartCookie();
  redirect("/");
}

export async function saveProfileAction(_: StoreState, form: FormData): Promise<StoreState> {
  const c = await getCustomer();
  if (!c) return signedOut;
  const ip = clientIp(await headers());
  const r = await runStore(async (tx) => {
    await updateProfile(
      tx,
      c.id,
      {
        firstName: field(form, "firstName"),
        lastName: field(form, "lastName"),
        phone: field(form, "phone"),
        whatsappOptIn: form.get("whatsappOptIn") === "on",
      },
      "account",
      ip,
    );
    return "Your details are saved.";
  });
  revalidatePath("/account/details");
  return r;
}

function addressFrom(form: FormData) {
  return {
    firstName: field(form, "firstName"),
    lastName: field(form, "lastName"),
    phone: field(form, "phone"),
    company: field(form, "company") || undefined,
    line1: field(form, "line1"),
    line2: field(form, "line2") || undefined,
    suburb: field(form, "suburb") || undefined,
    city: field(form, "city"),
    province: field(form, "province"),
    postalCode: field(form, "postalCode"),
  };
}

export async function saveAddressAction(
  addressId: string | null,
  _: StoreState,
  form: FormData,
): Promise<StoreState> {
  const c = await getCustomer();
  if (!c) return signedOut;
  const r = await runStore(async (tx) => {
    await saveAddress(tx, c.id, addressId, addressFrom(form), form.get("isDefault") === "on");
    return addressId ? "Address saved." : "Address added.";
  });
  if (r.ok) revalidatePath("/account/addresses");
  return r;
}

export async function deleteAddressAction(addressId: string, _: StoreState): Promise<StoreState> {
  const c = await getCustomer();
  if (!c) return signedOut;
  const r = await runStore(async (tx) => {
    await deleteAddress(tx, c.id, addressId);
    return "Address removed.";
  });
  if (r.ok) revalidatePath("/account/addresses");
  return r;
}

/** Save or unsave a product. Guests are sent to sign in and brought back to the product. */
export async function toggleWishlistAction(
  productId: string,
  backTo: string,
  _: StoreState,
): Promise<StoreState> {
  const c = await getCustomer();
  if (!c)
    return {
      ok: false,
      message: "Sign in to save items.",
      redirect: `/account/login?next=${encodeURIComponent(safeNext(backTo, "/"))}`,
    };
  const r = await runStore(async (tx) =>
    (await toggleWishlist(tx, c.id, productId)) ? "Saved to your wishlist." : "Removed from your wishlist.",
  );
  revalidatePath("/account/wishlist");
  revalidatePath(safeNext(backTo, "/"));
  return r;
}

export async function reorderAction(orderId: string, _: StoreState): Promise<StoreState> {
  const c = await getCustomer();
  if (!c) return signedOut;
  const cookie = await readCartId();
  let res: Awaited<ReturnType<typeof reorder>>;
  try {
    res = await getDb().transaction((tx) => reorder(tx, c.id, orderId, cookie));
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message, at: Date.now() };
    logger.error({ err }, "reorder failed");
    return { ok: false, message: "Something went wrong on our side. Please try again.", at: Date.now() };
  }
  if (res.cartId !== cookie) await writeCartId(res.cartId);
  revalidatePath("/cart");
  if (!res.added)
    return {
      ok: false,
      message: `None of these items can be ordered right now: ${res.skipped.join(", ")}.`,
      at: Date.now(),
    };
  if (res.skipped.length)
    return {
      ok: true,
      message: `Added to your bag. Not available now: ${res.skipped.join(", ")}.`,
      at: Date.now(),
    };
  return { ok: true, message: "Added to your bag.", redirect: "/cart", at: Date.now() };
}

/** The customer deletes their own account (POPIA). Orders stay, without their details. */
export async function deleteAccountAction(_: StoreState, form: FormData): Promise<StoreState> {
  const c = await getCustomer();
  if (!c) return signedOut;
  if (field(form, "confirm").toLowerCase() !== c.email.toLowerCase())
    return { ok: false, message: "Type your email address exactly to confirm." };
  const h = await headers();
  try {
    await getDb().transaction((tx) =>
      eraseCustomer(
        tx,
        { id: c.userId, email: "customer", ip: clientIp(h), userAgent: h.get("user-agent") },
        c.id,
        "customer",
      ),
    );
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "customer self-erasure failed");
    return { ok: false, message: "Something went wrong on our side. Please try again." };
  }
  await signOut();
  await clearCartCookie();
  return { ok: true, message: "Your account is deleted.", redirect: "/?account=deleted" };
}
