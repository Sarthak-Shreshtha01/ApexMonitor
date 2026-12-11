import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who the current request acts for, for Postgres row-level security (ADR-0002, migration 0013).
 * Set by requireAuth (a user: every project they belong to) and by the key middlewares (one
 * project). Queries made while a scope is active run as the `apexmonitor_tenant` role, which
 * only sees rows of these projects. Code outside a request (workers, boot) has no scope.
 */
export interface TenantScope {
  userId: string | null;
  projectIds: string[];
}

export const TENANT_ROLE = 'apexmonitor_tenant';

const storage = new AsyncLocalStorage<TenantScope>();
let active = false;

export function currentTenantScope(): TenantScope | undefined {
  return active ? storage.getStore() : undefined;
}

/** Runs `fn` (and everything it awaits) in `scope`. */
export function runInTenantScope<T>(scope: TenantScope, fn: () => T): T {
  return storage.run(scope, fn);
}

/**
 * Runs `fn` outside any tenant scope: for user-level writes made during an authenticated
 * request that belong to no project (e.g. an account email in the outbox).
 */
export function runUnscoped<T>(fn: () => T): T {
  return storage.exit(fn);
}

/** True once the database has the tenant role and policies, and this server can use them. */
export function isRowLevelSecurityActive(): boolean {
  return active;
}

export function setRowLevelSecurityActive(value: boolean): void {
  active = value;
}
