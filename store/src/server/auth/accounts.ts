import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { appKeyring, open, seal } from "@/server/crypto/secretbox";
import { UserError } from "@/server/errors";
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from "./password";
import { matchTotp, newTotpSecret } from "./totp";

/**
 * Accounts, sessions and sign-in links, on the store's own database. Nothing here reads cookies or
 * request headers (session.ts does), so all of it is tested against a real Postgres.
 */
const T = schema;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const cleanEmail = (email: string) => email.trim().toLowerCase();

const DAY_MS = 86_400_000;
/** Staff sign in again every two weeks. Customers stay signed in for two months. */
export const SESSION_DAYS = { password: 14, email: 60 } as const;
export type SignInMethod = keyof typeof SESSION_DAYS;

const LINK_MINUTES = 20;
const CODE_ATTEMPTS = 5;

type AuthUser = typeof T.authUsers.$inferSelect;

export interface Session {
  tokenHash: string;
  userId: string;
  email: string;
  method: SignInMethod;
  authenticatedAt: Date;
  hasMfa: boolean;
}

export async function createSession(
  db: DbOrTx,
  userId: string,
  method: SignInMethod,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS[method] * DAY_MS);
  await db
    .insert(T.authSessions)
    .values({ tokenHash: hashToken(token), userId, method, authenticatedAt: now, expiresAt });
  return { token, expiresAt };
}

export async function findSession(db: DbOrTx, token: string, now = new Date()): Promise<Session | null> {
  const [row] = await db
    .select({ s: T.authSessions, u: T.authUsers })
    .from(T.authSessions)
    .innerJoin(T.authUsers, eq(T.authUsers.id, T.authSessions.userId))
    .where(and(eq(T.authSessions.tokenHash, hashToken(token)), gt(T.authSessions.expiresAt, now)));
  if (!row) return null;
  return {
    tokenHash: row.s.tokenHash,
    userId: row.u.id,
    email: row.u.email,
    method: row.s.method,
    authenticatedAt: row.s.authenticatedAt,
    hasMfa: row.u.totpConfirmedAt !== null,
  };
}

export async function endSession(db: DbOrTx, token: string): Promise<void> {
  await db.delete(T.authSessions).where(eq(T.authSessions.tokenHash, hashToken(token)));
}

/** Sign a person out everywhere, or everywhere but here. */
export async function endUserSessions(db: DbOrTx, userId: string, exceptTokenHash?: string): Promise<void> {
  await db
    .delete(T.authSessions)
    .where(
      and(
        eq(T.authSessions.userId, userId),
        exceptTokenHash ? ne(T.authSessions.tokenHash, exceptTokenHash) : undefined,
      ),
    );
}

/** Create the account, or set a new password on it. Every existing session ends. */
export async function setPassword(db: DbOrTx, rawEmail: string, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new UserError(`Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`);
  const email = cleanEmail(rawEmail);
  const passwordHash = await hashPassword(password);
  const [u] = await db
    .insert(T.authUsers)
    .values({ email, passwordHash })
    .onConflictDoUpdate({ target: T.authUsers.email, set: { passwordHash } })
    .returning({ id: T.authUsers.id });
  await endUserSessions(db, u!.id);
  return u!.id;
}

const totpContext = (userId: string) => `totp:${userId}`;

/** Accept an authenticator code once: the step it belongs to is recorded and cannot be used again. */
async function useTotp(db: DbOrTx, u: AuthUser, code: string, now: Date): Promise<boolean> {
  if (!u.totpCiphertext) return false;
  const step = matchTotp(open(appKeyring(), u.totpCiphertext, totpContext(u.id)), code, now.getTime());
  if (step === null) return false;
  const used = await db
    .update(T.authUsers)
    .set({ totpLastStep: step })
    .where(
      and(
        eq(T.authUsers.id, u.id),
        or(isNull(T.authUsers.totpLastStep), lt(T.authUsers.totpLastStep, step)),
      ),
    )
    .returning({ id: T.authUsers.id });
  return used.length > 0;
}

export type PasswordCheck =
  | { status: "ok"; userId: string }
  | { status: "wrong" }
  /** The password is right and the account also needs its authenticator code. */
  | { status: "needs_code" }
  | { status: "wrong_code" };

export async function checkPassword(
  db: DbOrTx,
  rawEmail: string,
  password: string,
  code: string,
  now = new Date(),
): Promise<PasswordCheck> {
  const [u] = await db.select().from(T.authUsers).where(eq(T.authUsers.email, cleanEmail(rawEmail)));
  if (!(await verifyPassword(password, u?.passwordHash)) || !u) return { status: "wrong" };
  if (u.totpConfirmedAt) {
    if (!code.trim()) return { status: "needs_code" };
    if (!(await useTotp(db, u, code, now))) return { status: "wrong_code" };
  }
  return { status: "ok", userId: u.id };
}

/** Mark this session as freshly proven, for sensitive changes. */
export async function refreshAuthentication(db: DbOrTx, tokenHash: string, now = new Date()) {
  await db
    .update(T.authSessions)
    .set({ authenticatedAt: now })
    .where(eq(T.authSessions.tokenHash, tokenHash));
}

/** Start two-step set-up. It counts only once a code confirms the app was scanned. */
export async function beginTotp(db: DbOrTx, userId: string): Promise<string> {
  const secret = newTotpSecret();
  const updated = await db
    .update(T.authUsers)
    .set({ totpCiphertext: seal(appKeyring(), secret, totpContext(userId)), totpLastStep: null })
    .where(and(eq(T.authUsers.id, userId), isNull(T.authUsers.totpConfirmedAt)))
    .returning({ id: T.authUsers.id });
  if (!updated.length) throw new UserError("Two-step sign-in is already on.");
  return secret;
}

export async function confirmTotp(
  db: DbOrTx,
  userId: string,
  code: string,
  currentSession: string,
  now = new Date(),
): Promise<void> {
  const [u] = await db.select().from(T.authUsers).where(eq(T.authUsers.id, userId));
  if (!u || !(await useTotp(db, u, code, now)))
    throw new UserError("That code is not right. Check the time on your phone and try the newest code.");
  await db.update(T.authUsers).set({ totpConfirmedAt: now }).where(eq(T.authUsers.id, userId));
  // Anyone signed in elsewhere with only the password signs in again with a code.
  await endUserSessions(db, userId, currentSession);
}

export async function removeTotp(db: DbOrTx, userId: string): Promise<void> {
  await db
    .update(T.authUsers)
    .set({ totpCiphertext: null, totpConfirmedAt: null, totpLastStep: null })
    .where(eq(T.authUsers.id, userId));
}

/** A one-time link and code for a customer's email. Asking again replaces the earlier one. */
export async function issueSignInLink(
  db: DbOrTx,
  rawEmail: string,
  now = new Date(),
): Promise<{ token: string; code: string; minutes: number }> {
  const email = cleanEmail(rawEmail);
  const token = randomBytes(32).toString("base64url");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db
    .update(T.authCodes)
    .set({ usedAt: now })
    .where(and(eq(T.authCodes.email, email), isNull(T.authCodes.usedAt)));
  await db.insert(T.authCodes).values({
    email,
    tokenHash: hashToken(token),
    codeHash: hashToken(`${email}:${code}`),
    expiresAt: new Date(now.getTime() + LINK_MINUTES * 60_000),
  });
  return { token, code, minutes: LINK_MINUTES };
}

async function userFor(db: DbOrTx, email: string): Promise<string> {
  const [u] = await db
    .insert(T.authUsers)
    .values({ email })
    .onConflictDoUpdate({ target: T.authUsers.email, set: { email } })
    .returning({ id: T.authUsers.id });
  return u!.id;
}

/** Use a sign-in link. Returns the user, or null when it is unknown, used or expired. */
export async function redeemToken(
  db: DbOrTx,
  token: string,
  now = new Date(),
): Promise<{ id: string; email: string } | null> {
  const [row] = await db
    .update(T.authCodes)
    .set({ usedAt: now })
    .where(
      and(
        eq(T.authCodes.tokenHash, hashToken(token)),
        isNull(T.authCodes.usedAt),
        gt(T.authCodes.expiresAt, now),
      ),
    )
    .returning({ email: T.authCodes.email });
  return row ? { id: await userFor(db, row.email), email: row.email } : null;
}

/**
 * Use the 6 digit code instead of the link. Each wrong try is counted on the code itself. Do not
 * call this inside a transaction that rolls back on failure, or the count is lost.
 */
export async function redeemCode(
  db: DbOrTx,
  rawEmail: string,
  code: string,
  now = new Date(),
): Promise<string | null> {
  const email = cleanEmail(rawEmail);
  const [latest] = await db
    .select({ id: T.authCodes.id })
    .from(T.authCodes)
    .where(and(eq(T.authCodes.email, email), isNull(T.authCodes.usedAt), gt(T.authCodes.expiresAt, now)))
    .orderBy(desc(T.authCodes.createdAt))
    .limit(1);
  if (!latest) return null;
  const [tried] = await db
    .update(T.authCodes)
    .set({ attempts: sql`${T.authCodes.attempts} + 1` })
    .where(and(eq(T.authCodes.id, latest.id), lt(T.authCodes.attempts, CODE_ATTEMPTS)))
    .returning({ codeHash: T.authCodes.codeHash });
  if (tried?.codeHash !== hashToken(`${email}:${code.replace(/\s/g, "")}`)) return null;
  const [used] = await db
    .update(T.authCodes)
    .set({ usedAt: now })
    .where(and(eq(T.authCodes.id, latest.id), isNull(T.authCodes.usedAt)))
    .returning({ id: T.authCodes.id });
  return used ? userFor(db, email) : null;
}

export async function pruneAuth(db: DbOrTx, now = new Date()): Promise<void> {
  await db.delete(T.authSessions).where(lt(T.authSessions.expiresAt, now));
  await db.delete(T.authCodes).where(lt(T.authCodes.expiresAt, new Date(now.getTime() - DAY_MS)));
}
