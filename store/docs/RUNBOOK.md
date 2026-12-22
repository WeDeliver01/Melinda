# Runbook

| Piece    | Where                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `web`    | The shop and admin, on `127.0.0.1:3200` behind CloudPanel                                                                         |
| `worker` | Emails, reminders, unpaid order expiry                                                                                            |
| `db`     | Postgres 17. Not reachable from outside the containers                                                                            |
| Photos   | The `melindas-kitchen_media` Docker volume                                                                                        |
| Secrets  | `.env` holds the database password and `APP_ENCRYPTION_KEY`. Payment, maps and email keys are entered in **Admin > Integrations** |

All commands run on the server in the store folder, `/opt/melindas-kitchen/store`.

## Install

The domain must already point at the server. The server needs Docker with the Compose plugin.

```bash
git clone https://github.com/WeDeliver01/Melinda.git /opt/melindas-kitchen
```

```bash
cd /opt/melindas-kitchen/store && ./scripts/setup.sh melinda.example.co.za owner@example.co.za
```

To install another branch, add `-b <branch>` to the clone. The script writes `.env`, builds,
creates the database, imports products and photos, starts the store, adds the site and certificate
to CloudPanel and prints the owner's password once. It can be run again safely.

If CloudPanel already has a site for the domain the script leaves it alone. Remove that site in
CloudPanel once you are sure nothing on it is needed, then run the script again.

### The proxy

CloudPanel's reverse proxy sends the headers the store needs: `Host`, `X-Forwarded-Host`,
`X-Forwarded-Proto` and `X-Real-IP`. BobPay notifications are accepted only from BobPay's own
address, so `X-Real-IP` must be the true sender. If Cloudflare proxies the domain, set up nginx's
`real_ip` module with Cloudflare's ranges. Photo uploads need `client_max_body_size 40m;`.

## Deploy a new version

```bash
./scripts/deploy.sh
```

It pulls the current branch, builds, applies migrations, restarts and waits until the store is
healthy.

## Day to day

| Task                            | Command                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Status                          | `docker compose -f compose.prod.yml ps`                                                               |
| Logs                            | `docker compose -f compose.prod.yml logs --tail=100 web worker`                                       |
| Restart                         | `docker compose -f compose.prod.yml restart web worker`                                               |
| Add an admin, or a new password | `docker compose -f compose.prod.yml run --rm tools node dist/scripts/set-admin.mjs you@example.co.za` |
| Lost phone                      | The same, with `--reset-2fa`                                                                          |
| Remove an admin                 | The same, with `--revoke`                                                                             |

Failed jobs, webhook history and calls to outside services are in **Admin > Logs**.

## Backups

`./scripts/backup.sh` writes the database and photos to `/opt/backups/melindas-kitchen` and keeps 14
days. Run it nightly (`crontab -e`):

```bash
17 2 * * * cd /opt/melindas-kitchen/store && ./scripts/backup.sh >> /var/log/melindas-backup.log 2>&1
```

Copy the folder off the server as well: a backup on the same disk does not survive losing the disk.

### Restore

This replaces everything in the store with the backup.

```bash
docker compose -f compose.prod.yml stop web worker
```

```bash
docker compose -f compose.prod.yml exec -T db pg_restore -U melindas -d melindas --clean --if-exists --no-owner < /opt/backups/melindas-kitchen/db-<time>.dump
```

```bash
docker compose -f compose.prod.yml run --rm -T tools tar -xzf - -C /app/storage/media < /opt/backups/melindas-kitchen/media-<time>.tar.gz
```

```bash
docker compose -f compose.prod.yml up -d web worker
```

Integration keys open only with the same `APP_ENCRYPTION_KEY`.

## Moving to the real domain

1. Point the domain at the server and add it to CloudPanel as a reverse proxy to
   `http://127.0.0.1:3200`, with a certificate.
2. In `.env` set `APP_URL=https://<domain>` and `SITE_INDEXING=on`.
3. `./scripts/deploy.sh`.
4. **Admin > Integrations > Yoco**, if used: press _Register with Yoco_ again. BobPay needs nothing.
5. Make the temporary address redirect to the real one, so links in earlier emails keep working.

## Changing the encryption key

1. Put the old key in `APP_ENCRYPTION_KEYS_PREVIOUS` and a new one in `APP_ENCRYPTION_KEY`. Deploy.
2. Save each integration once in the admin.
3. Remove `APP_ENCRYPTION_KEYS_PREVIOUS`. Deploy.
