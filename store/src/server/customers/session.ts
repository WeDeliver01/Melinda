import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb, schema } from "@/db/client";
import { currentSession } from "@/server/auth/session";
import { readCartId, writeCartId } from "@/server/cart/cookie";
import { linkCustomerToUser, mergeCartOnSignIn } from "./service";

export interface SignedInUser {
  userId: string;
  email: string;
}

/** The signed-in person, or null for guests. */
export const getSignedInUser = cache(async (): Promise<SignedInUser | null> => {
  const s = await currentSession();
  return s ? { userId: s.userId, email: s.email } : null;
});

export type Customer = typeof schema.customers.$inferSelect;

/** The customer record of the signed-in user, or null. */
export const getCustomer = cache(async (): Promise<Customer | null> => {
  const user = await getSignedInUser();
  if (!user) return null;
  const [c] = await getDb()
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.userId, user.userId), isNull(schema.customers.erasedAt)));
  return c ?? null;
});

/** Only paths on this site, so a sign-in link cannot be used to send someone elsewhere. */
export function safeNext(next: string | null | undefined, fallback = "/account"): string {
  if (!next?.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}

/** For account pages: the customer, or a trip to the sign-in page that comes back here. */
export async function requireCustomer(path = "/account"): Promise<Customer> {
  const c = await getCustomer();
  if (c) return c;
  // Signed in but not linked yet: the finish route links the record (it can set cookies) and
  // comes back here.
  if (await getSignedInUser()) redirect(`/account/finish?next=${encodeURIComponent(path)}`);
  redirect(`/account/login?next=${encodeURIComponent(path)}`);
}

/**
 * Run after every successful sign-in: link the customer record (bringing guest orders along) and
 * merge the bag. Safe to call more than once.
 */
export async function finishSignIn(user: SignedInUser): Promise<void> {
  const cookieCart = await readCartId();
  const cartId = await getDb().transaction(async (tx) => {
    const customerId = await linkCustomerToUser(tx, { id: user.userId, email: user.email });
    return mergeCartOnSignIn(tx, customerId, cookieCart);
  });
  if (cartId && cartId !== cookieCart) await writeCartId(cartId);
}
