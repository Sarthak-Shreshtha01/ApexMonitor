# Deployment

Two images, both built from the repository root:

| Image | Dockerfile | Runs | Port |
|---|---|---|---|
| `apexmonitor-server` | `apps/server/Dockerfile` | API + workers + Socket.IO (`node dist/bootstrap.js`); migrations (`node dist/migrate.js`) | 3000 |
| `apexmonitor-web` | `apps/web/Dockerfile` | Next.js standalone server (`node apps/web/server.js`) | 3001 |

Both run as the non-root `node` user, have a Docker `HEALTHCHECK`, and contain no `.env` file.

## One server (recommended for launch)

A single VPS (4 vCPU / 8 GB RAM / 80 GB disk is plenty for a beta) runs everything with Docker Compose, plus Caddy for HTTPS and a daily backup job:

1. Create the server (Ubuntu LTS), install Docker, and point two DNS names at it (e.g. `app.example.com`, `api.example.com`). Open only ports 22, 80 and 443 in the firewall.
2. Create an S3-compatible bucket for backups with a different provider or region than the server (Backblaze B2, Cloudflare R2, AWS S3, Hetzner Object Storage), and an access key limited to that bucket.
3. Pick an SMTP provider and verify the sending domain (SPF and DKIM).
4. `git clone` the repository, `cp infra/compose/.env.example infra/compose/.env` and fill it in: secrets with `openssl rand -hex 32`, `API_BASE_URL=https://api…`, `FRONTEND_URL`/`CORS_ORIGINS=https://app…`, `APP_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL`, `BIND_ADDRESS=127.0.0.1`, `SMTP_URL`, `MAIL_FROM`, `BACKUP_*`.
5. Start it:

   ```bash
   docker compose -f infra/compose/docker-compose.prod.yml -f infra/compose/docker-compose.vps.yml \
     --env-file infra/compose/.env up -d --build --wait
   ```

   Caddy gets the certificates; the overlay sets `TRUST_PROXY=1`. Check `https://api…/ready`, sign up on `https://app…`, confirm the email arrives.
6. Run one backup now and restore it once before launch (below): `docker compose … exec backup backup.sh`.

This setup was rehearsed on 2026-12-12 with `.localhost` names: every service healthy, HTTPS and HTTP→HTTPS redirect, sign-up and Socket.IO through Caddy, row-level security active, GeoIP downloaded, a backup taken inside the stack.

### Uptime monitoring and the status page

`https://app…/status` is a public status page. It reads `GET https://api…/status`, which reports four components:

| Component | Degraded / down when |
| --- | --- |
| Dashboard and API | Postgres, Mongo or Redis unreachable (down) |
| Data ingestion | RabbitMQ unreachable (down); a worker queue without a consumer, or more than 50,000 messages waiting (degraded) |
| Alert evaluation | no alert pass has finished in 3 minutes (degraded; the alert loop records a heartbeat in Redis) |
| Alert notifications | a due email, Slack, webhook or in-app notification has waited more than 5 minutes (degraded) |

The page can't report that the whole server is down, so also use an **external** uptime monitor that runs somewhere else (UptimeRobot, Better Stack, Healthchecks, a second server). Check every minute, alert by email and SMS or phone:

1. `https://api…/ready`: expect 200 (any dependency down gives 503).
2. `https://api…/status`: expect the body to contain `"status":"operational"` (catches a stalled alert loop or notification backlog).
3. `https://app…/login`: expect 200 (the dashboard).
4. Optionally the backup: alert when `/backups/LAST_SUCCESS` in the backup volume is older than 26 hours (for example with a Healthchecks ping from a cron job on the server).

Many monitors can also publish their own status page on another domain, which stays up when this server doesn't; link it from the footer if you use one.

### Backups and restore

The `backup` service (`infra/backup/`) runs `pg_dump` and `mongodump` daily at `BACKUP_HOUR` (UTC), checks that both dumps read back, uploads them with checksums to `BACKUP_REMOTE` and keeps `BACKUP_KEEP_DAYS` (14) days, locally and remotely. `/backups/LAST_SUCCESS` holds the time of the last good backup. Redis and RabbitMQ are not backed up: Redis holds caches, rate limits and counters that rebuild themselves, and queued messages are processed within seconds.

Restore (see the runbook "Restoring from backup"): `docker compose … stop api`, then `docker compose … run --rm backup restore.sh --list` and `… restore.sh <id>`, flush Redis, start `api`.

**Restore drill, 2026-12-12:** a backup of the development stack (16 tables, 3,937 rows; 1.38 million Mongo documents, 49 MB compressed, 7 s) was uploaded, downloaded onto a new, freshly migrated Postgres and Mongo, and restored. Every table and collection count and every index matched, and an API started on the restored data signed in the same account and showed identical dashboard numbers. The drill found and fixed one issue: default privileges in the dump named the source server's database user, which failed the restore on a server with another user; they are now skipped (the migrate job creates them).

## Single host: Docker Compose

`infra/compose/docker-compose.prod.yml` runs Postgres, MongoDB, Redis, RabbitMQ, a one-shot `migrate` job, the API and the dashboard.

```bash
cp infra/compose/.env.example infra/compose/.env      # fill in every value; secrets: openssl rand -hex 32
docker compose -f infra/compose/docker-compose.prod.yml --env-file infra/compose/.env up -d --build --wait
```

- Only the API (`API_PORT`, default 3000) and the dashboard (`WEB_PORT`, 3001) are published. Databases and the broker are reachable only inside the compose network.
- Startup order: `postgres` healthy → `migrate` applies pending migrations and exits → `api` starts once Mongo, Redis and RabbitMQ are healthy → `web` starts once the API is healthy.
- Redis runs with `noeviction` and AOF persistence: rate-limit, idempotency and revocation entries must never be silently evicted.
- `docker compose stop api` (or a redeploy) sends SIGTERM; `stop_grace_period: 30s` gives the API's graceful shutdown (25 s) time to drain requests and queue consumers.
- Use URL-safe passwords (hex): they are embedded in connection URLs.

### TLS and URLs

Put a reverse proxy (Caddy, nginx, a cloud load balancer) in front of both ports and terminate TLS there. Set:

- `API_BASE_URL` to the API's public URL. It is also baked into the dashboard image as `NEXT_PUBLIC_API_URL`/`NEXT_PUBLIC_WS_URL` at build time, so rebuild `web` after changing it.
- `FRONTEND_URL` and `CORS_ORIGINS` to the dashboard's public URL.
- `SMTP_URL` and `MAIL_FROM` (the compose file refuses to start without them): password reset, email confirmation and alert email. Any SMTP provider works (Amazon SES, Postmark, Resend, Mailgun). Add the provider to the sending domain's SPF and DKIM records or the mail lands in spam. Check after deploying: request a password reset for your own account; failed `email.send` rows in `outbox` show delivery errors.
- Countries: the `geoip` service downloads DB-IP Lite into the `geoip_data` volume and checks daily for the new month's file; the API reads it read-only (`GEOIP_DB_PATH`). No account or key is needed.
- The proxy must pass WebSocket upgrades for `/socket.io/` to the API.
- `TRUST_PROXY` to the number of proxies in front of the API (usually `1`), so client IPs (rate limits, audit log, visitor counts) and CDN country headers are used. Leave it unset if clients reach the API directly: then those headers are ignored, because anyone could send them.

The refresh cookie is `Secure` in production, so browsers only send it over HTTPS (or `http://localhost`). If the dashboard and API are on different sites (not just subdomains), set `COOKIE_SAMESITE=none`.

Optional server-side redirect for signed-out visitors: set `COOKIE_DOMAIN` to a parent domain of both hosts (e.g. `.example.com`) so the dashboard can see the cookie, then `WEB_SESSION_COOKIE_CHECK=true`. Without the shared domain leave the check off; the dashboard still redirects in the browser.

### Optional settings

Legal pages: `/privacy` and `/terms` describe what this code collects and keeps. Set `OPERATOR_NAME` and `OPERATOR_CONTACT` (who runs the instance and how to reach them) and rebuild `web`; review both texts with your own adviser before a public launch, because they are a starting point, not legal advice for your situation.

Visitors-by-country map: by default the dashboard shows a ranked country list. To draw a map instead, set `MAP_TILE_URL` (a Leaflet URL template from a tile provider you have the rights to use, with its key if it needs one) and `MAP_TILE_ATTRIBUTION`, then rebuild `web`.


OAuth (`GOOGLE_*`, `GITHUB_*`), billing (`PHONEPE_*`) and other optional variables from [configuration.md](../reference/configuration.md) are not in the compose file, because empty values would fail validation. Add the ones you use in a `docker-compose.override.yml` next to it:

```yaml
services:
  api:
    environment:
      PHONEPE_ENV: production
      PHONEPE_MERCHANT_ID: ${PHONEPE_MERCHANT_ID}
      PHONEPE_SALT_KEY: ${PHONEPE_SALT_KEY}
```

and pass both files: `-f infra/compose/docker-compose.prod.yml -f infra/compose/docker-compose.override.yml`.

## More than one API replica

Supported: run more `api` containers behind the proxy (`docker compose … up -d --scale api=3` with the published port removed, or separate hosts). Queue work is shared, alert evaluation runs once per minute cluster-wide, and events reach websocket clients on every replica. No sticky sessions are needed. Run `migrate` once per release, not per replica.

## Database role for row-level security

Migration 0013 creates the non-login role `apexmonitor_tenant` and grants it to the user that runs migrations; the server switches to it for authenticated requests (row-level security). This needs a database user that may create roles (superuser or `CREATEROLE`), which the bundled Postgres has. On a managed database without that right the migration skips the role with a notice and the server logs `Row-level security inactive` at start-up; it still works with app-level checks only. To turn it on later, have an administrator run:

```sql
CREATE ROLE apexmonitor_tenant NOLOGIN NOBYPASSRLS NOINHERIT;
GRANT apexmonitor_tenant TO <app user>;
GRANT USAGE ON SCHEMA public TO apexmonitor_tenant;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO apexmonitor_tenant;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO apexmonitor_tenant;
```

then restart the server.

## Upgrades

1. Build or pull the new images.
2. Run migrations first: `docker compose … run --rm migrate` (compose also runs it on `up`). With `NODE_ENV=production` the API refuses to start while migrations are pending.
3. Restart `api`, then `web`.

## Not covered yet

- Point-in-time recovery for Postgres (WAL archiving): daily dumps lose up to a day of data in the worst case. Use a managed Postgres or add WAL-G when that is too much.
