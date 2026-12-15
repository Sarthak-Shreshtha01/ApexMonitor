# Local Development

## Prerequisites

- Node.js 20+ and npm 9+ (workspaces)
- Docker + Docker Compose
- Python 3.9+ (only for the Python SDK)

## 1. Install

```bash
git clone <repo-url> apexmonitor && cd apexmonitor
npm install
```

## 2. Start infrastructure

```bash
docker compose up -d
docker compose ps        # all four services should be "running"
```

| Service | URL |
|---|---|
| PostgreSQL | `localhost:9999` (db `apexmonitor`, user `pulse`) |
| MongoDB | `localhost:27018` |
| Redis | `localhost:6379` |
| RabbitMQ | `localhost:5672`, UI http://localhost:15672 (`pulse` / `pulse_dev`) |

## 3. Database schema

Migrations live in `scripts/migrations/` (`0001_initial_schema.sql`, `0002_…`) and are tracked in the `schema_migrations` table. `npm run dev:server` applies pending ones at startup; to run them yourself:

```bash
npm run db:migrate          # apply pending migrations
npm run db:migrate:status   # applied / pending (exits 2 if anything is pending)
npm run db:backfill:server-errors   # once after 0022: 5xx counts for older hours, from the raw logs
```

A database set up by hand with the old `init-postgres.sql` + `migrate-v*.sql` files is adopted automatically: every file is safe to re-apply, so the first run re-applies them and records them. To reset everything: `docker compose down -v && docker compose up -d`, then start the server.

## 4. Configure

```bash
cp .env.example .env                       # repo root, NOT apps/server/.env
# set JWT_SECRET and ARGON2_PEPPER to 32+ random chars: openssl rand -base64 48

cat > apps/web/.env.local <<'EOF'
NEXT_PUBLIC_API_URL=http://localhost:3000
NEXT_PUBLIC_WS_URL=http://localhost:3000
EOF
```

Without `SMTP_URL`, account emails (password reset, email confirmation) are printed to the API's console as `📧 [Mail]` with their link; open the link to finish the flow.

## 5. Run

```bash
npm run dev:server                # API + workers + Socket.IO on :3000
npm run dev:web -- -p 3001        # dashboard on :3001 (matches CORS_ORIGINS / FRONTEND_URL)
```

Check: `curl localhost:3000/ready` should report all dependencies healthy.

## 6. Send test data

To watch live traffic flow through the real pipeline, run `APEX_API_KEY=<ingest key> npm run demo:app`: a small shop API instrumented with the TypeScript SDK and a load driver (`RPS`, `DURATION_S`), with an incident after 90 s (checkout fails, search slows; `INCIDENT_AFTER_S`, `INCIDENT_FOR_S`). Open Live Traffic and add an alert rule on `/api/checkout` to see it fire and recover.

Countries for API requests and page views: `npm run geoip:update` downloads the free DB-IP country database to `data/geoip/` (git-ignored); then set `GEOIP_DB_PATH=data/geoip/dbip-country-lite.mmdb` in `.env` and restart the API.

Quickest: `npm run dev:seed` creates a demo account (`demo@example.com`, password in `scripts/dev-seed.mjs`) with five projects, each a different kind of service (shop API, payments gateway, mobile backend, marketing site, internal admin) with its own endpoints, callers and incidents: 14 days of API traffic with a daily and weekly rhythm (`SEED_DAYS`, and `SEED_VOLUME` to scale it), a bank outage and a slow release in the past, a latency spike now, browser page views and web vitals, Production/Staging/CI keys, alert rules, two teammates and a pending invitation, so every dashboard page and timeframe has something to show. Clients come from real ISP address ranges, so with the GeoIP database (`npm run geoip:update`) API requests resolve to countries too. About 150,000 requests; it takes under a minute. Start the API with `TRUST_PROXY=loopback` (or put it in `.env`) to see the seeded countries; without it the API ignores the country headers the seed sends. `API_URL=… npm run dev:seed` targets another API. By hand:

1. Register at http://localhost:3001/register (creates a default project).
2. Create an ingest key on **Keys**.
3. Send a batch:

```bash
curl -X POST localhost:3000/api/v1/ingest \
  -H "x-api-key: proj_…" -H "content-type: application/json" \
  -d '{"projectId":"proj_…","logs":[{"method":"GET","endpoint":"/users/1","statusCode":200,"latencyMs":42,"timestamp":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'"}]}'
```

4. Open **Live traffic** and **Overview**. RUM traffic generators: `scripts/rum-smoke.sh`, `scripts/rum-loop.sh`.

## 7. Build and checks

```bash
npm run validate:migrations
npm run build --workspace=apps/server   # type check + bundle to apps/server/dist/bootstrap.js
npm start --workspace=apps/server       # run the production bundle (same env vars as dev)
docker build -f apps/server/Dockerfile -t apexmonitor-server .   # server image, from the repo root
npm run build --workspace=apps/web
npm run build:sdks
npm run conformance:sdks
```

To run the image against the local stack, pass configuration as environment variables (the image never contains a `.env`):

```bash
docker run --rm --network host --env-file .env apexmonitor-server
```

The image runs as the non-root `node` user, has a `HEALTHCHECK` on `/health`, and does not run database migrations.

Tests: `npm test`, `npm run test:integration` and `npm run test:e2e` (browser); see [testing-strategy.md](testing-strategy.md).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Invalid environment variables` listing every var | No `.env` at the repo root and nothing exported |
| `Invalid environment variables` | Check names (`MONGO_URI`, `PG_URI`) and 32-char secrets |
| CORS errors in browser | Add the web origin to `CORS_ORIGINS` |
| `relation "users" does not exist` | Migrations not applied (step 3) |
| Ingest returns 202 but no data | Check RabbitMQ UI for consumers on `*_queue`; server logs for worker errors |
