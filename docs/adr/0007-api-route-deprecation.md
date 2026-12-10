# 0007. Canonical routes and how old ones are deprecated

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** project owner

## Context

Several operations had two routes (KI-23): `/auth/login` and `/users/login`, `/auth/logout` and `/users/logout`, ingest keys at `POST /auth/keys` and `POST /keys`. Members lived under `/users/:projectId/members` although they belong to a project, and RUM keys were created at `/auth/rum-keys` but listed and revoked under `/keys/rum`. SDKs and scripts in the wild call the old paths, so removing them outright would break integrations.

## Decision

Canonical routes (all under `/api/v1`):

| Operation | Canonical | Deprecated alias |
|---|---|---|
| Sign up | `POST /auth/register` | `POST /users/register` |
| Log in / out | `POST /auth/login`, `POST /auth/logout` | `POST /users/login`, `POST /users/logout` |
| Create ingest key | `POST /keys` → `{keyId, projectId, label, plaintextKey, …}` | `POST /auth/keys` → `{key}` (old shape kept) |
| Create RUM key | `POST /keys/rum` | `POST /auth/rum-keys` |
| Members | `/projects/:projectId/members[/:memberId]` | `/users/:projectId/members[/:memberId]` |

- There is one implementation per operation; an alias calls the canonical handler (except `POST /auth/keys`, which keeps its old response shape on top of the same service).
- Every deprecated alias answers with `Deprecation` (RFC 9745), `Sunset` (RFC 8594) and `Link: <canonical>; rel="successor-version"` headers, and is listed in `docs/reference/api.md`.
- Aliases keep working for the whole of API v1 and are removed no earlier than **2027-06-30**, and only in `/api/v2`.
- The SDKs call canonical routes from their next release. Their public methods keep their signatures (the TS SDK's `keys.create` maps the new response to the old `{key}`), so upgrading an SDK is not a breaking change.

## Alternatives considered

| Option | Pros | Cons |
|---|---|---|
| Remove duplicates now | Smallest surface | Breaks existing clients without warning |
| Keep both, undocumented | No work | Two implementations drift (they already had: different error codes) |
| Redirects (307/308) | One handler | Clients and proxies handle redirected POSTs and cookies inconsistently |

## Consequences

- Clients see the deprecation in headers and docs before anything is removed.
- `/users/login` now behaves exactly like `/auth/login`, including its error code (`UNAUTHORIZED` instead of `INVALID_CREDENTIALS` for a wrong password).
