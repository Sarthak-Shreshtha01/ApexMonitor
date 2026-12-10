import { Pool, PoolClient, QueryResult } from 'pg';
import { currentTenantScope, setRowLevelSecurityActive, TENANT_ROLE, TenantScope } from '@shared/tenancy/tenant-scope';
import { config } from '@config';
import { migrationStatus, runMigrations } from './migrations';

let pool: Pool;

export async function connectPostgres(): Promise<void> {
  pool = new Pool({
    connectionString: config.PG_URI,
    max: 20, // Connection pool size
    idleTimeoutMillis: 30_000,
  });

  const client = await pool.connect();
  await client.query('SELECT 1'); // Ping to verify
  client.release();
  console.log('✅ [PostgreSQL] Connected');
  await detectRowLevelSecurity();
}

/**
 * Turns row-level security on if migration 0013 created the tenant role and this connection
 * may switch to it; otherwise logs why it stays off (app-level checks still apply).
 */
export async function detectRowLevelSecurity(): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT r.rolname IS NOT NULL AS has_role,
            COALESCE(pg_has_role(current_user, r.oid, 'MEMBER'), FALSE) AS can_switch,
            EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation') AS has_policies
       FROM (SELECT 1) one LEFT JOIN pg_roles r ON r.rolname = $1`,
    [TENANT_ROLE],
  );
  const { has_role: hasRole, can_switch: canSwitch, has_policies: hasPolicies } = rows[0];
  const active = Boolean(hasRole && canSwitch && hasPolicies);
  setRowLevelSecurityActive(active);
  if (active) console.log('✅ [PostgreSQL] Row-level security active');
  else if (hasPolicies || hasRole) {
    console.warn(
      `⚠️ [PostgreSQL] Row-level security inactive (${!hasRole ? `role ${TENANT_ROLE} missing` : !canSwitch ? `cannot SET ROLE ${TENANT_ROLE}` : 'policies missing'}); app-level access checks only`,
    );
  }
  return active;
}

/** Starts a transaction as the tenant role with the scope's identity (one round trip). */
function scopeSql(client: PoolClient, scope: TenantScope): string {
  return (
    `BEGIN; SET LOCAL ROLE ${TENANT_ROLE}; ` +
    `SELECT set_config('app.user_id', ${client.escapeLiteral(scope.userId ?? '')}, true), ` +
    `set_config('app.project_ids', ${client.escapeLiteral(scope.projectIds.join(','))}, true)`
  );
}

type QueryArgs = [text: unknown, values?: unknown];

type RawQuery = (...a: QueryArgs) => Promise<QueryResult>;

/** Runs one statement in its own scoped transaction. `raw` must be the unpatched query. */
async function inScopedTransaction(raw: RawQuery, client: PoolClient, scope: TenantScope, args: QueryArgs): Promise<QueryResult> {
  await raw(scopeSql(client, scope));
  try {
    const result = await raw(...args);
    await raw('COMMIT');
    return result;
  } catch (error) {
    await raw('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

/** Pool facade for a tenant scope: every statement runs as the tenant role (RLS applies). */
function scopedPool(base: Pool, scope: TenantScope): Pool {
  const query = async (...args: QueryArgs) => {
    const client = await base.connect();
    try {
      return await inScopedTransaction(client.query.bind(client) as RawQuery, client, scope, args);
    } finally {
      client.release();
    }
  };

  // A checked-out client for explicit transactions: BEGIN also takes on the tenant role;
  // statements outside BEGIN/COMMIT get their own scoped transaction.
  const connect = async () => {
    const client = await base.connect();
    const original = client.query.bind(client) as RawQuery;
    const release = client.release.bind(client);
    let inTransaction = false;
    const patched = async (...args: QueryArgs) => {
      const sql = typeof args[0] === 'string' ? args[0].trim().toUpperCase() : '';
      if (sql === 'BEGIN') {
        inTransaction = true;
        return original(scopeSql(client, scope));
      }
      if (sql === 'COMMIT' || sql === 'ROLLBACK') {
        inTransaction = false;
        return original(...args);
      }
      if (inTransaction) return original(...args);
      return inScopedTransaction(original, client, scope, args);
    };
    Object.assign(client, {
      query: patched,
      release: (err?: Error | boolean) => {
        // Back to the pool's own methods before the connection is reused.
        delete (client as { query?: unknown }).query;
        delete (client as { release?: unknown }).release;
        return release(err);
      },
    });
    return client;
  };

  return Object.assign(Object.create(base) as Pool, { query, connect });
}

export async function closePostgres(): Promise<void> {
  if (pool) await pool.end();
}

/**
 * The Postgres pool. Inside a tenant scope (an authenticated request) it is a facade whose
 * statements run as the `apexmonitor_tenant` role, so row-level security applies.
 */
export function getPg(): Pool {
  if (!pool) throw new Error('Postgres not connected');
  const scope = currentTenantScope();
  return scope ? scopedPool(pool, scope) : pool;
}
/**
 * Brings the schema up to date before anything else touches the database.
 * With DB_AUTO_MIGRATE (default outside production) pending migrations are applied;
 * otherwise the process refuses to start and names them, so a production deploy can't run
 * new code against an old schema. Run `npm run db:migrate` (or `node dist/migrate.js`).
 */
export async function ensureSchemaUpToDate(): Promise<void> {
  const client = await getPg().connect(); // one session: the advisory lock is per connection
  try {
    const status = await migrationStatus(client);
    if (status.pending.length === 0) return;
    const names = status.pending.map((m) => m.name);
    if (!config.DB_AUTO_MIGRATE) {
      throw new Error(
        `Database has ${names.length} pending migration(s): ${names.join(', ')}. Run "npm run db:migrate" (or "node dist/migrate.js") first.`,
      );
    }
    const applied = await runMigrations(client, undefined, (line) => console.log(`[migrate] ${line}`));
    console.log(`✅ [PostgreSQL] Applied ${applied.length} migration(s)`);
  } finally {
    client.release();
  }
  await detectRowLevelSecurity();
}
