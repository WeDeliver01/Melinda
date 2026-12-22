# Melinda's Kitchen store: notes for Claude Code

Read `docs/ARCHITECTURE.md` before changing behaviour. These rules are not negotiable:

- Money is integer cents. ZAR only. No floats.
- An order is paid only by a verified server-to-server notification or an admin confirming EFT.
- Webhooks are stored in `webhook_inbox` before processing and processed idempotently.
- Stock is reserved in the same transaction that creates the order. So is the day's last place.
- Prices, choices, discounts and delivery are worked out again on the server.
- Order lines snapshot what was sold: label, value and amount of every choice.
- Every admin change writes `audit_log` in the same transaction.
- A change and the job it needs are written in one transaction (`enqueue(tx, ...)`).
- The studio is a private home. Its street address appears only on paid collection orders, and
  never in this repository. Customers never see the distance or the rate per km.
- Melinda must be able to add a flavour, product or price without a developer.

## Conventions

- Services take `db: DbOrTx` so callers control the transaction.
- Third-party credentials live in `integration_configs`, encrypted. Never read them from `process.env`, never log them, never send them to the browser. Add integrations in `src/server/integrations/registry.ts`.
- Business rules live in `src/server/settings/registry.ts` (schema, default, description) with a form in `fields.ts`. Never hard-code a number the owner might want to change.
- Every table has RLS enabled with no policies (`.enableRLS()`); `tests/rls.test.ts` enforces it.
- Redirects in route handlers use `redirect("/path")` from `next/navigation`. An address built from `request.url` is the container's own (`0.0.0.0:3000`) in production.
- In a raw `sql` subquery write column names in full: Drizzle leaves the table name out.
- Colours and spacing are measured from the original site: `../docs/reference/tokens.css`.
- Exact versions in `package.json`.
- No em dashes or en dashes in copy, docs or commit messages.

## Commands

`pnpm check` runs lint, types, tests and build. Tests need Postgres at `TEST_DATABASE_URL`.
After a schema change: `pnpm db:generate --name <change>` and commit the SQL in `db/migrations`.
