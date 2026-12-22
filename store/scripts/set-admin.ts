import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { createDb, schema } from "@/db/client";
import { audit } from "@/server/audit";
import { cleanEmail, endUserSessions, removeTotp, setPassword } from "@/server/auth/accounts";

/**
 * Create an admin, or give an existing one a new password. The password is generated and shown
 * once, so it never ends up in the shell history.
 *
 *   docker compose -f compose.prod.yml run --rm migrate node dist/scripts/set-admin.mjs you@example.com
 *
 * --reset-2fa also turns off two-step sign-in (a lost phone). --revoke removes access.
 */
async function main() {
  const args = process.argv.slice(2);
  const email = cleanEmail(args.find((a) => !a.startsWith("--")) ?? "");
  if (!email.includes("@")) throw new Error("Usage: set-admin <email> [--reset-2fa | --revoke]");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { db, sql } = createDb(url, 1);
  const actor = { id: null, email: "cli:set-admin" };
  try {
    if (args.includes("--revoke")) {
      const [staff] = await db
        .update(schema.staffMembers)
        .set({ active: false })
        .where(eq(schema.staffMembers.email, email))
        .returning();
      if (!staff) throw new Error(`${email} is not an admin.`);
      await endUserSessions(db, staff.userId);
      await audit(db, actor, { action: "staff.revoked", entityType: "staff_member", entityId: staff.userId });
      console.log(`Revoked admin access for ${email}.`);
      return;
    }
    const password = randomBytes(15).toString("base64url");
    await db.transaction(async (tx) => {
      const userId = await setPassword(tx, email, password);
      if (args.includes("--reset-2fa")) await removeTotp(tx, userId);
      await tx
        .insert(schema.staffMembers)
        .values({ userId, email, role: "super_admin", active: true })
        .onConflictDoUpdate({ target: schema.staffMembers.userId, set: { active: true, email } });
      await audit(tx, actor, { action: "staff.granted", entityType: "staff_member", entityId: userId });
    });
    console.log(`${email} can sign in at /admin with this password: ${password}`);
    console.log("Save it in a password manager now. It is not shown again.");
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
