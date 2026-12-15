# Configuration

## Server (`apps/server`)

Read from the process environment and validated with Zod by `apps/server/src/config/config.ts`; the process exits with a list of problems if a value is missing or invalid. For local development, a **`<repo-root>/.env`** file is loaded when present (it never overrides variables already set, and is ignored when `NODE_ENV=test`). Copy `.env.example` to `.env` to start. The file is found by walking up from the server code to the directory containing `package-lock.json`, so it works from `src/` and from the built `dist/`; set `ENV_FILE=/path/to/file` to load a different file.

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `development` \| `test` \| `production` |
| `PORT` | no | `3000` | HTTP + Socket.IO port |
| `MONGO_URI` | **yes** | n/a | e.g. `mongodb://localhost:27018/apexmonitor` |
| `PG_URI` | **yes** | n/a | e.g. `postgresql://pulse:pulse_dev_password@localhost:9999/apexmonitor` |
| `REDIS_URL` | **yes** | n/a | e.g. `redis://localhost:6379` |
| `RABBITMQ_URL` | **yes** | n/a | e.g. `amqp://pulse:pulse_dev@localhost:5672` |
| `JWT_SECRET` | **yes** | n/a | ≥32 chars. Signs access tokens; refresh and OAuth-state keys are derived from it unless overridden |
| `JWT_REFRESH_SECRET` | no | derived from `JWT_SECRET` | ≥32 chars. Dedicated refresh-token signing key; changing it logs everyone out |
| `ARGON2_PEPPER` | **yes** | n/a | ≥32 chars. Appended to API keys before hashing; changing it invalidates all keys |
| `CORS_ORIGINS` | **yes** | n/a | Comma-separated origins (HTTP + Socket.IO) |
| `DB_AUTO_MIGRATE` | no | `true` unless `NODE_ENV=production` | Apply pending migrations at startup. When `false`, the API refuses to start while migrations are pending |
| `MIGRATIONS_DIR` | no | `<repo>/scripts/migrations` | Where migration files are read from |
| `SHUTDOWN_TIMEOUT_MS` | no | `25000` | Longest a SIGTERM/SIGINT shutdown may take before the process exits with code 1. Keep it below your orchestrator's kill grace period (Kubernetes default 30 s) |
| `COOKIE_SECURE` | no | `true` in production (or with `COOKIE_SAMESITE=none`), else `false` | `Secure` flag on the refresh cookie |
| `COOKIE_SAMESITE` | no | `lax` | `lax` \| `strict` \| `none`. Use `none` only if the web app and API are on different sites (requires Secure) |
| `COOKIE_DOMAIN` | no | unset (API host only) | Share the cookie across subdomains, e.g. `.example.com` |
| `TRUST_PROXY` | no | unset (none) | Proxies in front of the API: a hop count (`1` for one load balancer) or Express addresses/subnets (`loopback, 10.0.0.0/8`). Only then are the client IP taken from `X-Forwarded-For` (rate limits, audit log, visitor counting) and browser-analytics country/region from CDN headers (`CF-IPCountry`, `X-Vercel-IP-Country`, …). `true` is refused |
| `RATE_LIMIT_RPM` | no | `60000` | Ingest **events** per minute per project on the FREE tier (sliding window); PRO gets 10×. RUM default is 2× this |
| `RUM_RATE_LIMIT_RPM` | no | `2 × RATE_LIMIT_RPM` | RUM events per minute per project |
| `LOG_LEVEL` | no | `info` | `debug` \| `info` \| `warn` \| `error` |
| `API_BASE_URL` | no | `http://localhost:3000` | Public API URL (OAuth redirects) |
| `FRONTEND_URL` | no | `http://localhost:3001` | Web URL (OAuth callback redirect, links in account emails) |
| `GEOIP_DB_PATH` | no | unset | Country database in MaxMind DB format (DB-IP Lite or GeoLite2 Country). Gives API requests a country (from the client IP the SDK reports) and page views one when no trusted CDN header is present. Reloaded within 10 minutes when the file is replaced. `npm run geoip:update` downloads DB-IP Lite (CC BY 4.0; the dashboard shows the attribution). Unset or unreadable: no countries |
| `ANTHROPIC_API_KEY` | no | unset | Enables the optional AI summary on the Incident analysis page (`POST /analysis/ai-summary`). Only aggregated counts are sent to Claude (see the API reference). Unset: the button is hidden and the rule-based findings still work |
| `AI_ANALYSIS_MODEL` | no | `claude-opus-5-5` | Claude model for the AI summary. Requests use server-side refusal fallbacks |
| `SMTP_URL` | no (required by `docker-compose.prod.yml`) | unset | Outbound email (account emails and alert email), e.g. `smtps://user:pass@smtp.example.com:465`. Unset: account emails (reset, verification) are printed to the server log outside production; in production they are not sent and their outbox rows end as failed |
| `MAIL_FROM` | no | `ApexMonitor <no-reply@localhost>` | Sender of account emails |
| `AUTH_RATE_LIMIT_RPM` | no | `20` | Sign-in / sign-up / password-reset / verify attempts per minute per email address; per client IP it is 5× this |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` | no | n/a | Google OAuth |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `GITHUB_REDIRECT_URI` | no | n/a | GitHub OAuth |

### Billing (PhonePe)

Billing is **off** unless both `PHONEPE_MERCHANT_ID` and `PHONEPE_SALT_KEY` are set; then `POST /billing/checkout` and the webhook answer `503`. There are no built-in credentials.

| Variable | Default | Description |
|---|---|---|
| `PHONEPE_ENV` | `sandbox` | `sandbox` \| `production`; selects the PhonePe pay endpoint |
| `PHONEPE_MERCHANT_ID` | unset | Set together with `PHONEPE_SALT_KEY` |
| `PHONEPE_SALT_KEY` | unset | Signs checkout requests and verifies webhooks |
| `PHONEPE_SALT_INDEX` | `1` | |
| `PHONEPE_CLIENT_ID` | unset | PhonePe PG v2 OAuth client (AutoPay). Set together with the next three, or none |
| `PHONEPE_CLIENT_SECRET` | unset | |
| `PHONEPE_CLIENT_VERSION` | `1` | |
| `PHONEPE_WEBHOOK_USERNAME` | unset | The username/password configured for the AutoPay webhook on the PhonePe dashboard; callbacks must carry `Authorization: SHA256(username:password)` |
| `PHONEPE_WEBHOOK_PASSWORD` | unset | |
| `BILLING_SELLER_NAME` | `ApexMonitor` | Seller on invoices |
| `BILLING_SELLER_ADDRESS` | unset | |
| `BILLING_SELLER_GSTIN` | unset | With it, invoices are tax invoices and the price (GST included) is split into taxable value and CGST+SGST (same state as the buyer, or no buyer state) or IGST. Without it no GST is shown |
| `BILLING_SELLER_STATE_CODE` | unset | Required with a GSTIN; must equal its first two digits |
| `BILLING_INVOICE_PREFIX` | `AM` | 1–3 capital letters; numbers are `AM/26-27/000001` (gapless per financial year, April–March IST) |

**AutoPay** (UPI mandates) is on when `PHONEPE_CLIENT_ID`/`SECRET` and the webhook credentials are set: the Billing page offers it, and a `BillingWorker` runs every 5 minutes (one replica per pass) to start renewals 3 days before the paid period ends, debit 24 h after PhonePe's pre-debit notice, check payment status, and retry a failed renewal daily (3 attempts, emailing the user each time). One-off payments (`PHONEPE_MERCHANT_ID`/`SALT_KEY`) still work and also get invoices.

The server refuses to start with `NODE_ENV=production` if billing is enabled with `PHONEPE_ENV=sandbox` or with PhonePe's public test merchant `PGTESTPAYUAT`. For local sandbox testing, set PhonePe's published test values: `PHONEPE_MERCHANT_ID=PGTESTPAYUAT`, `PHONEPE_SALT_KEY=099eb0cd-02cf-4e2a-8aca-3e6c6aff0399`, `PHONEPE_SALT_INDEX=1`. After payment PhonePe sends the user to `${FRONTEND_URL}/billing?checkout=<transaction id>`.

Generate secrets with:

```bash
openssl rand -base64 48
```

## Web (`apps/web`)

Next.js reads `apps/web/.env.local`.

| Variable | Example | Description |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:3000` | REST base URL |
| `NEXT_PUBLIC_WS_URL` | `http://localhost:3000` | Socket.IO URL |
| `NEXT_PUBLIC_MAP_TILE_URL` | unset | Optional Leaflet tile URL template (`https://tiles.example.com/{z}/{x}/{y}.png`) for the visitors-by-country map. Unset: a ranked country list, with no third-party requests from viewers' browsers. Build-time |
| `NEXT_PUBLIC_MAP_TILE_ATTRIBUTION` | unset | Attribution text your tile provider requires. Build-time |
| `NEXT_PUBLIC_OPERATOR_NAME` | unset | Who runs this instance (a person or company), named on `/privacy` and `/terms`. Unset: the pages say so. Build-time |
| `NEXT_PUBLIC_OPERATOR_CONTACT` | unset | How to reach the operator about privacy or the terms (an email address or URL). Build-time |
| `WEB_SESSION_COOKIE_CHECK` | `true` | Runtime, server only (default off). Redirect dashboard pages to `/login` on the server when the API's `refresh_token` cookie is missing. Turn on only when the dashboard can see that cookie: same host as the API, or `COOKIE_DOMAIN` set to a parent domain of both. See `docs/architecture/frontend.md#auth-gating` |

Run the web app on a port that isn't the API's (e.g. `npm run dev:web -- -p 3001`) and include it in `CORS_ORIGINS`.

## Local infrastructure (`docker-compose.yml`)

| Service | Host port | Credentials (dev only) |
|---|---|---|
| MongoDB 7 | 27018 | none |
| PostgreSQL 16 | 9999 | db `apexmonitor`, user `pulse`, password `pulse_dev_password` |
| Redis 7 | 6379 | none; `maxmemory 256mb`, `allkeys-lru` |
| RabbitMQ 3.13 | 5672, UI 15672 | `pulse` / `pulse_dev` |

## CI secrets (GitHub Actions)

| Secret | Used by |
|---|---|
| `NPM_TOKEN` | `release-sdks.yml` npm publish |
| `PYPI_API_TOKEN` | `release-sdks.yml` PyPI upload |
