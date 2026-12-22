#!/usr/bin/env bash
# Set the store up on a server for the first time, from this folder:
#   ./scripts/setup.sh <domain> <owner email>
# Writes .env with fresh passwords, builds and starts the store, fills it with the products and
# photos, creates the owner's sign-in, and adds the site to CloudPanel when that is installed.
# Safe to run again: it keeps an existing .env, products and site.
set -euo pipefail
cd "$(dirname "$0")/.."

DOMAIN="${1:-}"
EMAIL="${2:-}"
if [[ ! "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]+$ || "$EMAIL" != *@*.* ]]; then
  echo "Usage: ./scripts/setup.sh melinda.example.co.za owner@example.co.za" >&2
  exit 1
fi
command -v docker >/dev/null || { echo "Docker is not installed on this server." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "The Docker Compose plugin is not installed." >&2; exit 1; }
PORT="${WEB_PORT:-3200}"

if [[ -f .env ]]; then
  echo "==> Keeping the existing .env"
  PORT="$(sed -n 's/^WEB_PORT=//p' .env)"
  PORT="${PORT:-3200}"
else
  if ss -ltnH "sport = :$PORT" 2>/dev/null | grep -q .; then
    echo "Port $PORT is in use. Choose another: WEB_PORT=3210 ./scripts/setup.sh $DOMAIN $EMAIL" >&2
    exit 1
  fi
  echo "==> Writing .env"
  (
    umask 077
    cat > .env <<EOF
APP_URL=https://$DOMAIN
SITE_INDEXING=off
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
WEB_PORT=$PORT
LOG_LEVEL=info
MEDIA_DIR=/app/storage/media
EOF
  )
fi

compose() { docker compose -f compose.prod.yml "$@"; }

echo "==> Building (a few minutes the first time)"
compose build web
echo "==> Preparing the database"
compose run --rm tools
echo "==> Adding products, photos and pages"
compose run --rm tools node dist/scripts/seed.mjs
echo "==> Starting"
compose up -d web worker

if command -v clpctl >/dev/null; then
  if [[ -e "/etc/nginx/sites-enabled/$DOMAIN.conf" ]]; then
    echo "==> CloudPanel already has a site for $DOMAIN. Leaving it as it is."
    echo "    It must be a reverse proxy to http://127.0.0.1:$PORT for the store to show."
  else
    echo "==> Adding $DOMAIN to CloudPanel"
    clpctl site:add:reverse-proxy --domainName="$DOMAIN" --reverseProxyUrl="http://127.0.0.1:$PORT" \
      --siteUser="mk-store" --siteUserPassword="$(openssl rand -hex 16)"
    clpctl lets-encrypt:install:certificate --domainName="$DOMAIN" ||
      echo "    No certificate yet. Check that $DOMAIN points at this server, then use CloudPanel > SSL/TLS."
  fi
else
  echo "==> Point your reverse proxy for $DOMAIN at http://127.0.0.1:$PORT (docs/RUNBOOK.md)."
fi

for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    echo "==> Owner sign-in"
    if [[ -f .owner-created ]]; then
      echo "    Already created. For a new password:"
      echo "    docker compose -f compose.prod.yml run --rm tools node dist/scripts/set-admin.mjs $EMAIL"
    else
      compose run --rm tools node dist/scripts/set-admin.mjs "$EMAIL"
      touch .owner-created
    fi
    echo
    echo "Ready: https://$DOMAIN and https://$DOMAIN/admin"
    exit 0
  fi
  sleep 2
done
echo "The store did not start. Recent logs:" >&2
compose logs --tail=50 web >&2
exit 1
