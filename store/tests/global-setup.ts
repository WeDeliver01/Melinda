import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import type { TestProject } from "vitest/node";
import { createDb } from "../src/db/client";

/**
 * Integration tests run against a real Postgres. Set TEST_DATABASE_URL to a server you can create
 * databases on (CI uses a service container). One database is migrated and then copied for each
 * test worker, so test files can run side by side.
 */
export default async function setup(project: TestProject) {
  const admin = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/postgres";
  process.env.APP_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
  const urlFor = (name: string) => {
    const url = new URL(admin);
    url.pathname = `/${name}`;
    return url.toString();
  };
  const root = postgres(admin, { max: 1, onnotice: () => {} });
  await root.unsafe("DROP DATABASE IF EXISTS mk_test WITH (FORCE)");
  await root.unsafe("CREATE DATABASE mk_test");

  const { db, sql } = createDb(urlFor("mk_test"), 1);
  // A role with no rights of its own, to prove that row level security hides everything from it.
  await sql.unsafe(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    END $$;
  `);
  await migrate(db, { migrationsFolder: resolve("db/migrations") });
  await sql.unsafe("GRANT USAGE ON SCHEMA public TO anon");
  await sql.unsafe("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon");
  await sql.end();

  for (let i = 1; i <= Number(project.config.maxWorkers); i++) {
    await root.unsafe(`DROP DATABASE IF EXISTS mk_test_${i} WITH (FORCE)`);
    await root.unsafe(`CREATE DATABASE mk_test_${i} TEMPLATE mk_test`);
  }
  await root.end();
  process.env.TEST_DATABASE_BASE = urlFor("mk_test");
}
