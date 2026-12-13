# Launch Readiness

This document captures the operational rules for shipping ApexMonitor to an actual startup.

## Security and Compliance

- Audit logging is stored in `audit_logs` with actor, project, resource, and metadata fields.
- Sensitive events that should be audited include sign-in, sign-up, key creation, key revocation, project creation, member changes, and profile updates.
- API keys and RUM keys are never stored in plaintext after issuance.
- Raw telemetry IP addresses are hashed before persistence.
- Default project posture remains free for now; no paid-plan enforcement is enabled.
- Retention defaults stay at 90 days for project data unless a customer contract says otherwise.

### Secret and Key Rotation

- Rotate JWT and webhook secrets on a fixed schedule.
- Rotate API and RUM keys on a customer-controlled schedule.
- Revoke and reissue keys when a secret leak, contractor handoff, or environment compromise occurs.
- Keep a documented break-glass path for emergency secret replacement.

### Retention and Delete Policy

- Keep raw logs and raw RUM data bounded by retention policy.
- Delete or archive customer data when the retention window expires.
- Honor user and customer deletion requests by removing or anonymizing user-linked data where the schema allows it.
- Keep compliance decisions documented per environment and per tenant.

### Backup and Restore

- Back up PostgreSQL, MongoDB, and Redis state on a daily schedule.
- Test restore into a non-production environment before launch.
- Confirm point-in-time recovery works for PostgreSQL and that raw event stores can be restored without schema drift.
- Keep a restore checklist and a recovery-time target.

## Release Governance

- CI must run migration validation, backend build, web build, SDK build, and SDK conformance checks.
- Release workflow must require an explicit `release_version` input.
- Release scripts must fail if package versions do not match the requested version.
- Keep changelog updates in the same PR as code changes.
- Do not publish SDKs unless builds and conformance pass.
- Keep rollback simple: publish a corrected patch version and retain the prior package version for consumers.

### Environment Promotion Rules

- Promote only from passing CI.
- Keep development, staging, and production separate.
- Require migration validation before any database-affecting deployment.
- Use a canary or small tenant rollout before moving to wider production usage.

## Support and Incident Workflow

- Define severity levels: SEV-1 for outage, SEV-2 for major degradation, SEV-3 for partial impact, SEV-4 for minor issues.
- Route SEV-1 and SEV-2 alerts to the on-call owner immediately.
- Support escalates product-impacting issues to engineering with request IDs, tenant IDs, and timestamps.
- Post customer-visible outage updates quickly, then update status until resolution.
- Keep an incident timeline, root cause, fix, and prevention action for every meaningful outage.

### Customer Communication

- Use one customer-facing status channel.
- Acknowledge the issue early, even before root cause is known.
- Tell customers what is impacted, what is not, and the next update time.
- Close the incident only after validation and monitoring confirm stability.

## Final Production Validation

Before broad launch:

1. Run load tests against ingest, metrics, logs, and websocket fan-out.
2. Run failure drills for Redis, RabbitMQ, MongoDB, and PostgreSQL.
3. Run a backup and restore test into a clean environment.
4. Dogfood the product with one real tenant before broader rollout.
5. Confirm audit logs, alerts, and incident routing work in the live environment.

## Plans and billing

- Every project starts on the free plan; usage limits protect the service and never block onboarding.
- PRO is ₹2,999 per 30 days (GST included), paid by PhonePe UPI AutoPay (2026-12-12): the first debit approves the mandate; renewals start 3 days before the period ends, PhonePe notifies the payer, and the debit follows 24 h later. A failed renewal is retried daily, 3 times, with an email each time; PRO lasts until the end of what was paid. Every payment gets a numbered invoice (GST split when `BILLING_SELLER_GSTIN` is set). A one-off PhonePe payment still works too.
- Tested against a faked PhonePe only. Before selling: get PhonePe AutoPay activated on the merchant account, run one real ₹1 mandate in UAT and then production, and check the webhook `Authorization` format against a real callback (PhonePe's docs don't state the encoding; the server accepts the hex SHA-256, with or without a `SHA256 ` prefix).
- Not built: organisations (billing is per account owner), refunds (do them on the PhonePe dashboard), credit notes.

## Readiness assessment (2026-12-11)

What was checked, end to end:

- **Every suite green:** server unit (with coverage gate), integration against real Postgres/Mongo/Redis/RabbitMQ, web, SDK conformance, Python SDK, Playwright e2e (incl. a developer-role test), lint, format, dependency audit (production: 0 advisories).
- **Data correctness:** with seeded traffic, every dashboard number (requests, errors, top endpoints, status split, page views, sessions, visitors, countries) was compared with the raw databases and matched; percentiles are within histogram precision. All pages use the same hour-aligned window.
- **Load:** `npm run test:load` accepted ~7k events/s on one process with no loss and no duplicates. Reads slow down near saturation (p95 around 3 s), so run several replicas for real traffic.
- **Broker outage drill:** RabbitMQ stopped for 15 s mid-load. Ingest answered 503 (nothing accepted that could not be queued), the SDKs retry 503, and after recovery every accepted log and page view was stored exactly once. Dashboard reads stayed up.
- **First run:** sign up → create key from the Overview onboarding → paste the curl snippet → the page fills in by itself within seconds.
- **Roles:** developers see keys and alert rules read-only; owner-only actions are not offered.

Open before selling widely:

1. Configure `SMTP_URL` on the production server (password reset and email confirmation are built, 2026-12-12, but send nothing without it).
2. Billing: AutoPay, dunning and invoices are built (2026-12-12); a real UAT mandate and the webhook check above remain, and a CA should confirm the invoice format for your GST registration.
3. Legal pages (`/terms`, `/privacy`, `/refunds`) are drafts written from what the code does; they need a lawyer's review for the markets you sell in. Decisions they leave to you:
   - **Refund policy** (`/refunds`): drafted as no refund for the current period, refund of mistaken charges reported within 30 days, and a pro-rata refund if you end the service. Refunds are made by hand in the PhonePe dashboard; the code never refunds.
   - **Governing law and courts**: not stated yet (for example the laws of India, courts in your city).
   - **Legal entity**: set `NEXT_PUBLIC_OPERATOR_NAME` to the registered business name and `NEXT_PUBLIC_OPERATOR_CONTACT` to an address that is read; the privacy page names that contact as the grievance officer (IT Rules 2011, DPDP Act 2023) with a 30-day reply.
   - **Invoice retention** (CA): invoices are never deleted, which covers the GST and income-tax periods; confirm with your CA.
   - PhonePe's merchant review usually checks for terms, privacy, refund and contact pages on the site; all four are linked from the footer.
4. A real deployment: the one-server setup, backups and a tested restore exist (2026-12-12, see deployment.md); still to do on the real server: create it, run one restore there, failure drills for Postgres/Mongo/Redis, and point an external uptime monitor at `/ready` and `/status` (the public status page exists, 2026-12-12).
5. ~~Dev-tool advisories that need Vitest 4~~ Done 2026-12-12: Vitest 5, `npm audit` clean, coverage re-baselined with sign-off.

Verdict: ready for a free beta and hand-sold early customers; not yet for self-serve paid sign-ups.
