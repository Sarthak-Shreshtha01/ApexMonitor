# Known Issues

_Audited: 2026-11-10 against commit `debac85`; KI-33 to KI-40 found by the test suite; KI-42 to KI-52 found by a hands-on UI/UX review on 2026-12-10 against `1ee7846`._

Every issue that can be expressed as a test has an expected-failure test (see `docs/guides/testing-strategy.md#known-bug-tests`). Fixing an issue makes its test pass, which the runner flags until the test is converted to a normal one.

Each issue has an ID referenced from [`plan.md`](../plan.md). When you fix one, delete its entry in the same PR (git history keeps the record) and update the plan checkbox.

**Severity**

| Level | Meaning |
|---|---|
| **P0** | Security hole or cross-tenant data exposure. Fix before anyone else touches the system. |
| **P1** | Blocks launch: wrong data, data loss, or a core flow that does not work. |
| **P2** | Must fix before real traffic or multiple replicas. |
| **P3** | Cleanup / consistency. |

---

## P0

_None open._

---

## P1

### KI-7 Billing has no subscription lifecycle
`modules/billing/*`: one successful payment upgrades the user to PRO forever. There is no billing period, renewal, expiry or downgrade, and billing is per user, not per org. (Configuration was fixed: no sandbox fallbacks, production guard, redirect from `FRONTEND_URL`, 401 on bad signatures.)
**Fix:** plan Phase 5 (real subscriptions).

---

## P2

---

## P3

### KI-53 Aggregates are kept forever
Raw data expires (request logs after 90 days, raw browser events after 7, via Mongo TTL), but `hourly_metrics`, `hourly_rum_metrics`, `insights` and `alert_events` in Postgres are never pruned, and retention isn't configurable per project. Fine for a beta; it grows by one row per endpoint+method per hour.
**Fix:** a once-per-cluster pruning job (Redis lock, like the alert loop) or partitioning by month, planned with the ClickHouse rollup tiers (P3).

### KI-23 Duplicate and misplaced routes
- `/auth/login` and `/users/login`, `/auth/logout` and `/users/logout` both exist.
- Ingest-key issuance exists at both `POST /auth/keys` and `POST /keys`.
- Member management lives at `/users/:projectId/members` instead of `/projects/:projectId/members`.

### KI-51 Legal pages and map tiles
There are no Terms of Service or Privacy Policy pages; they need your own text before a public launch. The Live Traffic map uses Carto's free basemap tiles, which can show an "API KEY" watermark instead of tiles; choosing a tile provider (and key, if any) is an operator decision (`apps/web/shared/ui/GeoIpLeafletMapClient.tsx`).
