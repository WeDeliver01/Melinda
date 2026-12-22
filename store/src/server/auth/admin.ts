import "server-only";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb, schema } from "@/db/client";
import type { Actor } from "@/server/audit";
import { cached } from "@/server/cache";
import { clientIp } from "@/server/request-ip";
import { currentSession } from "./session";

/** Changing payment or bank details requires a sign-in within this window. */
const STEP_UP_MAX_AGE_MS = 10 * 60_000;

export interface AdminSession {
  userId: string;
  email: string;
  role: "super_admin";
  authenticatedAt: Date;
  hasMfa: boolean;
  tokenHash: string;
}

/**
 * The signed-in admin, or null. Only a password sign-in counts: a customer link sent to the same
 * address opens the shop account, never the admin. The staff table is checked on every request, so
 * revoking access takes effect immediately.
 */
export const getAdmin = cache(async (): Promise<AdminSession | null> => {
  const s = await currentSession();
  if (s?.method !== "password") return null;
  const staff = await activeStaff(s.userId);
  if (!staff) return null;
  return {
    userId: s.userId,
    email: staff.email,
    role: staff.role,
    authenticatedAt: s.authenticatedAt,
    hasMfa: s.hasMfa,
    tokenHash: s.tokenHash,
  };
});

/** The active staff row for a user. Cached: revoking access reaches every server process at once. */
function activeStaff(userId: string) {
  return cached(`staff:${userId}`, ["staff_members"], 30_000, async () => {
    const [staff] = await getDb()
      .select()
      .from(schema.staffMembers)
      .where(and(eq(schema.staffMembers.userId, userId), eq(schema.staffMembers.active, true)));
    return staff ?? null;
  });
}

/** For admin pages and actions: the admin, or a redirect to sign in. */
export async function requireAdmin(): Promise<AdminSession> {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}

export class ReauthRequiredError extends Error {
  constructor() {
    super("Please confirm your password to continue.");
    this.name = "ReauthRequiredError";
  }
}

/** For sensitive actions: throws ReauthRequiredError unless the admin signed in recently. */
export async function requireRecentAuth(): Promise<AdminSession> {
  const admin = await requireAdmin();
  if (Date.now() - admin.authenticatedAt.getTime() > STEP_UP_MAX_AGE_MS) throw new ReauthRequiredError();
  return admin;
}

/** The admin as an audit actor, with IP and user agent from the request. */
export async function actorFor(admin: AdminSession): Promise<Actor> {
  const h = await headers();
  return { id: admin.userId, email: admin.email, ip: clientIp(h), userAgent: h.get("user-agent") };
}
