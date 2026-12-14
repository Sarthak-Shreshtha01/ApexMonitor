# Security Model

## Principals and credentials

| Principal | Credential | Header | Verified in | Grants |
|---|---|---|---|---|
| Dashboard user | Access JWT (HS256, 15 min, `tokenType: access`) | `Authorization: Bearer` | `shared/middleware/require-auth.ts` → `shared/auth/tokens.ts#verifyAccessToken` | User APIs; project APIs after membership check |
| Dashboard user | Refresh JWT (30 days) | httpOnly cookie `refresh_token` only (requires `X-Requested-With`); never sent or accepted in a body | `modules/auth/auth.controller.ts#refresh`, `shared/auth/session-cookie.ts` | New token pair |
| Backend service | Ingest API key `proj_…` | `x-api-key` | `modules/auth/middleware/auth.middleware.ts#validateApiKey` | Write to `/ingest` for the key's project |
| Browser | RUM write key | `x-rum-key` + `Origin` | `#validateRumWriteKey` | Write to `/rum` from allowed origins |
| Payment provider | `X-VERIFY` signature | header | `shared/utils/phonepe.utils.ts` | Upgrade subscription |
| Socket client | Access JWT in `join` payload | n/a | `modules/websocket/websocket.service.ts` | Join project room |

## Authorisation

- **Project membership** is the tenancy boundary. `requireProjectAccess` loads the user's projects and checks the requested `projectId`; `requireOwner: true` restricts key issuance and member management to owners.
- Roles: `owner` (manages keys, members, alert rules) and `developer` (reads all project data). Enforced by Zod on the member routes and by a CHECK constraint on `project_members.role` (v9). A project always keeps at least one owner: removing or demoting the last one is refused.
- Services for `keys` and `rum` reads do their own membership checks (throw `PROJECT_ACCESS_DENIED`).

- **Row-level security** (ADR-0002, migration 0013) backs this up in Postgres. An authenticated request runs its queries as the non-login role `apexmonitor_tenant`, with `app.user_id` and `app.project_ids` (all projects of the user, or the key's project) set per transaction. Policies on every tenant table only show and accept rows of those projects, so a handler that forgets `requireProjectAccess` or a project filter still cannot read or change another tenant's data. Workers, migrations and unauthenticated paths (login, key validation) use the connecting role and are not restricted. MongoDB (raw logs, RUM events) and the user-level tables (`users`, `subscriptions`, `billing_checkouts`) are not covered. See [backend.md](backend.md#row-level-security).

**Invariant to keep:** the project a request acts on must come from a verified credential. Dashboard routes satisfy this through `requireProjectAccess`; ingest uses the project bound to the API key and rejects a mismatching body `projectId` with 403.

## Secrets at rest

| Secret | Storage |
|---|---|
| User passwords | argon2id |
| API / RUM keys | argon2id(key + `ARGON2_PEPPER`) (64 MB memory cost); only a 10-char display prefix stored in clear. Rows are found by `key_lookup` = HMAC-SHA256 of the key with a secret derived from the pepper (`modules/auth/key-material.ts`), then verified with argon2. Validated keys are cached in Redis for 5 min under sha256(key), and revoking a key evicts it at once (`modules/auth/key-cache.ts`) |
| JWT signing | Access: `JWT_SECRET`. Refresh: `JWT_REFRESH_SECRET`, or a key derived from `JWT_SECRET` (HMAC) when unset. OAuth state: derived key. All HS256 with a `tokenType` claim checked on verify (`shared/auth/tokens.ts`) |
| OAuth / PhonePe | env vars |

## Privacy

- Client IPs in request logs: `HMAC-SHA256(JWT_SECRET, ip:projectId:YYYY-MM-DD)`. Keyed, because an unkeyed hash of an IPv4 address can be reversed by trying all 2³² addresses; not linkable across days or projects. Anyone with `JWT_SECRET` and the data can still test a guessed address, so treat both as personal data.
- RUM visitor/session IDs: HMAC of IP + UA (+ session id) with a daily salt, keyed the same way.
- Client IPs come from `X-Forwarded-For` only behind proxies named in `TRUST_PROXY`, and browser-analytics country/region from CDN headers likewise.
- Audit log entries keep the actor's IP and user agent as sent (security record, kept indefinitely).
- The dashboard's [privacy policy](../../apps/web/app/(legal)/privacy/page.tsx) and terms are templates for the operator to review.
- Raw logs auto-expire after 90 days, raw RUM after 7 days. Aggregates are kept indefinitely.
- No PII fields are expected in telemetry, but `tags`, `userAgent`, and RUM `metadata` are free-form.

## Transport and HTTP hardening

- `helmet` defaults, CORS allow-list from `CORS_ORIGINS` with credentials.
- JSON body limit 2 MB; ingest batch ≤ 500 logs; RUM batch ≤ 200 events.
- Request ID on every response (`x-request-id`).

## Browser sessions

- The web app keeps the access token (15 min) in memory only and never writes tokens to localStorage.
- Every sign-in is a recorded session (`user_sessions`, `modules/auth/session.*`). A refresh token exists only for a session and carries its id (`sid`); refreshing needs the session to be live, and both tokens carry the id. Signing a session out (sign out, Settings → "Where you're signed in", "Sign out everywhere else", a password reset) revokes the row and sets a Redis marker for 16 minutes, so `requireAuth` refuses that session's access tokens at once instead of when they expire. If Redis is down the marker check lets signed, unexpired tokens through. Refresh tokens from before sessions existed carry no id and are refused: users sign in again once after the upgrade.
- The refresh token reaches browsers only as the httpOnly `refresh_token` cookie: `Secure` by default in production, `SameSite=Lax`, path `/`, 30 days (`COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN`).
- CSRF: a refresh that relies on the cookie must send `X-Requested-With`. A custom header forces a CORS preflight, which only `CORS_ORIGINS` pass, so other sites can't make a browser renew a session. With `SameSite=Lax` the cookie isn't sent on cross-site POSTs anyway.

## Logs

Request logs (`shared/utils/logger.ts`) replace credentials with `[REDACTED]`: `Authorization`, `Cookie`, `x-api-key`, `x-rum-key`, `Set-Cookie`, `x-access-token`, redirect `Location`, and query parameters such as `code`, `state`, `token`, `key`. Add new credential headers to `REDACTED_LOG_PATHS`.

## Outbound webhooks

Alert webhooks go to user-supplied URLs, so they are sent only through `shared/net/webhook.ts#sendWebhook`:

- `https:` only, no credentials in the URL
- the target must be a public address: loopback, private, link-local (cloud metadata), CGNAT, multicast, reserved, NAT64/6to4 and IPv4-mapped forms of those are refused
- literal IPs are checked before connecting; hostnames are checked inside the socket's DNS lookup, so the address that was checked is the one connected to (no DNS-rebinding gap)
- redirects are not followed; 5 s timeout for the whole request

Alert webhooks are sent by the outbox relay (ADR-0006); a URL refused by these checks fails its outbox row permanently instead of being retried.

Any new outbound call to a user-supplied URL must use `sendWebhook` (or the same guards).

## Account recovery

Password reset and email verification use single-use links (`modules/auth/account.*`, migration 0015). The token is 32 random bytes; only its SHA-256 is stored, so a database reader can't use a pending link. Links expire (reset 60 min, verification 24 h), a new one retires the older ones, and using one is an `UPDATE … RETURNING`, so two concurrent uses can't both succeed. Forgot-password answers the same for unknown emails. A reset ends every session: their refresh and access tokens stop at once. Emails go through the outbox (`email.send`) and `shared/net/mailer.ts`; without SMTP in production they are not sent rather than logged (the log would then hold working reset links). Login, sign-up and the recovery endpoints are rate limited per email and per IP (`shared/middleware/auth-rate-limit.ts`); a Redis outage lets requests through rather than locking everyone out.

## Audit

`audit_logs` records sign-in/up, password resets, email verification, key create/revoke, project create, member changes, profile updates (`shared/services/audit-log.service.ts`). There's no UI or export yet.

## Open gaps

| ID | Gap |
|---|---|
| n/a | `/metrics/system` is unauthenticated and exposes queue/dependency details |
| n/a | Unverified accounts are not restricted: verification is recorded and shown, but nothing requires it yet |
| n/a | Rate limits slow guessing per email and IP; there is no account lockout or 2FA |
| n/a | Row-level security covers Postgres only; MongoDB reads rely on the app-level checks |

Reporting vulnerabilities: add a `SECURITY.md` with a contact before public launch (plan Phase 6).
