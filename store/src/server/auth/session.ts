import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { getDb } from "@/db/client";
import { createSession, endSession, findSession, type Session, type SignInMethod } from "./accounts";

/** `__Host-` ties the cookie to this exact site over https. Browsers refuse it on plain http. */
export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-mk_session" : "mk_session";

/** The signed-in session of this request, or null. Looked up once per request. */
export const currentSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? findSession(getDb(), token) : null;
});

/** Sign this browser in. Ends the session it had, so a session id never survives a sign-in. */
export async function startSession(userId: string, method: SignInMethod): Promise<void> {
  const store = await cookies();
  const previous = store.get(SESSION_COOKIE)?.value;
  const db = getDb();
  if (previous) await endSession(db, previous);
  const { token, expiresAt } = await createSession(db, userId, method);
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await endSession(getDb(), token);
  store.delete({ name: SESSION_COOKIE, path: "/", secure: process.env.NODE_ENV === "production" });
}
