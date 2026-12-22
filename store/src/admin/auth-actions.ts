"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { getDb, schema } from "@/db/client";
import { audit } from "@/server/audit";
import {
  beginTotp,
  checkPassword,
  cleanEmail,
  confirmTotp,
  refreshAuthentication,
  removeTotp,
} from "@/server/auth/accounts";
import { actorFor, requireAdmin, requireRecentAuth } from "@/server/auth/admin";
import { startSession } from "@/server/auth/session";
import { totpUri } from "@/server/auth/totp";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { enforceLimit, hitLimit, tooManyMessage } from "@/server/rate-limit";
import { clientIp } from "@/server/request-ip";
import { getSetting } from "@/server/settings/service";

export type SignInResult = { status: "ok" } | { status: "code" } | { status: "error"; message: string };

const WRONG = "That email and password do not match.";
const WRONG_CODE = "That code is not right. Each code works once, and a new one shows every 30 seconds.";

/** Limits guessing per visitor and per account, so many addresses cannot share the work. */
async function limitSignIn(email: string): Promise<string | null> {
  try {
    await enforceLimit("adminSignIn");
  } catch (err) {
    if (isUserError(err)) return err.message;
    throw err;
  }
  const r = await hitLimit(getDb(), "adminSignIn", `email:${email}`);
  return r.ok ? null : tooManyMessage(r.retryAfterSeconds);
}

/** Email and password, then the same call again with the code when the account uses two steps. */
export async function adminSignInAction(input: {
  email: string;
  password: string;
  code?: string;
}): Promise<SignInResult> {
  const email = cleanEmail(String(input.email ?? "")).slice(0, 200);
  const limited = await limitSignIn(email);
  if (limited) return { status: "error", message: limited };
  const db = getDb();
  const r = await checkPassword(
    db,
    email,
    String(input.password ?? "").slice(0, 500),
    String(input.code ?? "").slice(0, 20),
  );
  if (r.status === "needs_code") return { status: "code" };
  if (r.status === "wrong_code") return { status: "error", message: WRONG_CODE };
  if (r.status === "wrong") return { status: "error", message: WRONG };
  const [staff] = await db
    .select({ userId: schema.staffMembers.userId })
    .from(schema.staffMembers)
    .where(and(eq(schema.staffMembers.userId, r.userId), eq(schema.staffMembers.active, true)));
  if (!staff) return { status: "error", message: WRONG };
  await startSession(r.userId, "password");
  const h = await headers();
  await audit(
    db,
    { id: r.userId, email, ip: clientIp(h), userAgent: h.get("user-agent") },
    { action: "admin.signed_in", entityType: "staff_member", entityId: r.userId },
  );
  return { status: "ok" };
}

/** Confirm it is still the same person before a sensitive change. */
export async function confirmIdentityAction(input: {
  password: string;
  code?: string;
}): Promise<SignInResult> {
  const admin = await requireAdmin();
  const limited = await limitSignIn(admin.email);
  if (limited) return { status: "error", message: limited };
  const r = await checkPassword(
    getDb(),
    admin.email,
    String(input.password ?? "").slice(0, 500),
    String(input.code ?? "").slice(0, 20),
  );
  if (r.status === "needs_code") return { status: "code" };
  if (r.status === "wrong_code") return { status: "error", message: WRONG_CODE };
  if (r.status === "wrong" || r.userId !== admin.userId)
    return { status: "error", message: "That password is not right." };
  await refreshAuthentication(getDb(), admin.tokenHash);
  return { status: "ok" };
}

type Outcome<T = unknown> =
  | ({ status: "ok" } & T)
  | { status: "reauth" }
  | { status: "error"; message: string };

async function sensitive<T>(fn: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { status: "ok", ...(await fn()) };
  } catch (err) {
    if (err instanceof Error && err.name === "ReauthRequiredError") return { status: "reauth" };
    if (isUserError(err)) return { status: "error", message: err.message };
    if (err instanceof Error && "digest" in err) throw err;
    logger.error({ err }, "two-step change failed");
    return { status: "error", message: "Something went wrong. The error has been logged." };
  }
}

export async function startTwoStepAction(): Promise<Outcome<{ qr: string; secret: string }>> {
  return sensitive(async () => {
    const admin = await requireRecentAuth();
    const db = getDb();
    const [secret, profile] = await Promise.all([
      beginTotp(db, admin.userId),
      getSetting(db, "store.profile"),
    ]);
    const qr = await QRCode.toDataURL(totpUri(secret, admin.email, profile.name), { margin: 1, width: 352 });
    return { qr, secret };
  });
}

export async function confirmTwoStepAction(code: string): Promise<Outcome<object>> {
  return sensitive(async () => {
    const admin = await requireAdmin();
    await enforceLimit("adminSignIn");
    await confirmTotp(getDb(), admin.userId, String(code).slice(0, 20), admin.tokenHash);
    await audit(getDb(), await actorFor(admin), {
      action: "admin.two_step_on",
      entityType: "staff_member",
      entityId: admin.userId,
    });
    return {};
  });
}

export async function stopTwoStepAction(): Promise<Outcome<object>> {
  return sensitive(async () => {
    const admin = await requireRecentAuth();
    await removeTotp(getDb(), admin.userId);
    await audit(getDb(), await actorFor(admin), {
      action: "admin.two_step_off",
      entityType: "staff_member",
      entityId: admin.userId,
    });
    return {};
  });
}
