# Melinda's Kitchen store

The whole shop in one app: storefront, checkout, customer accounts and admin. No WordPress.
Next.js 16, Postgres, a background worker, run with Docker Compose.

- **How it works:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Install, deploy, back up:** [docs/RUNBOOK.md](docs/RUNBOOK.md)
- **Before opening:** [docs/GO-LIVE.md](docs/GO-LIVE.md)

## Local development

Needs Node 22+, pnpm 10 (`corepack enable`) and Postgres 16 or newer.

```bash
pnpm install
cp .env.example .env         # set DATABASE_URL and APP_ENCRYPTION_KEY
pnpm db:migrate
pnpm seed                    # products, photos, pages (needs the variables from .env in the shell)
pnpm admin:set you@example.co.za
pnpm dev                     # http://localhost:3000, admin at /admin
pnpm worker                  # emails and other background work, in a second terminal
```

`db:migrate`, `seed`, `admin:set` and `worker` read the environment, not `.env`. In Bash, load it
first with `set -a; source .env; set +a`.

## Checks

```bash
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres pnpm test
pnpm check                   # lint, types, tests, production build
E2E_BASE_URL=http://localhost:3000 pnpm e2e
```

Tests create their own `mk_test` databases on the server named by `TEST_DATABASE_URL`. The browser
tests fill a bag but never place an order, so they can run against the live store.

## Layout

```
app/                 pages: (store), admin, api
src/server/          services: catalogue, cart, orders, fulfilment, payments, auth, settings
src/store/ src/admin/ src/ui/   interface pieces
src/content/         page sections, original copy, redirects from the old site
src/db/              tables and database client
worker/              background jobs (second container)
seed/                products, options and photos for the first import
db/migrations/       SQL migrations, made with drizzle-kit
tests/ e2e/          Vitest against a real Postgres, Playwright in a browser
```
