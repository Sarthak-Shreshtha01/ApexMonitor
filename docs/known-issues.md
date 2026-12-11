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

### KI-7 Billing is prepaid, per user, with no invoices
`modules/billing/*`: a payment buys 30 days of PRO (renewals extend it, and it ends on its own), but renewal is manual (no autopay mandate), billing is per user rather than per org, and there are no invoices, tax fields or payment reminders. Paid plans aren't offered in the dashboard yet.
**Fix:** plan Phase 5 (orgs, recurring billing, invoices).

---

## P2


---

## P3

### KI-53 Aggregates are kept forever
Raw data expires (request logs after 90 days, raw browser events after 7, via Mongo TTL), but `hourly_metrics`, `hourly_rum_metrics`, `insights` and `alert_events` in Postgres are never pruned, and retention isn't configurable per project. Fine for a beta; it grows by one row per endpoint+method per hour.
**Fix:** a once-per-cluster pruning job (Redis lock, like the alert loop) or partitioning by month, planned with the ClickHouse rollup tiers (P3).

