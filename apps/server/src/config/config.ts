import { z } from 'zod';
import { parseTrustProxy } from '../shared/net/trust-proxy';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

// 1. Resolve the optional .env file at the repository root: the nearest ancestor of this
//    file that holds package-lock.json. Works from src/ (tsx), from the bundled dist/, and
//    finds nothing in a container image without the repo (where env vars are used instead).
//    ENV_FILE overrides the location.
function findRepoEnvFile(): string | null {
  if (process.env.ENV_FILE) return path.resolve(process.env.ENV_FILE);
  let dir = __dirname;
  for (let depth = 0; depth < 8; depth++) {
    if (fs.existsSync(path.join(dir, 'package-lock.json'))) return path.join(dir, '.env');
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
const envPath = findRepoEnvFile();

// 2. Load it when present (local development). Containers, CI and tests provide
//    variables through the environment instead; values already set are never overridden.
//    Tests never read .env so they are deterministic regardless of local files.
if (process.env.NODE_ENV !== 'test' && envPath && fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, quiet: true });
}

/** PhonePe's public test merchant; allowed only outside production. */
export const PHONEPE_SANDBOX_MERCHANT_ID = 'PGTESTPAYUAT';

// 4. Validate with Zod
/** An optional setting where an empty value (docker compose passes unset variables as "") means unset. */
const blankAsUnset = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema);

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    MONGO_URI: z.string().url(),
    PG_URI: z.string().url(),
    REDIS_URL: z.string().url(),
    RABBITMQ_URL: z.string().url(),

    JWT_SECRET: z.string().min(32),
    // Optional dedicated key for refresh tokens; when unset a key is derived from JWT_SECRET.
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    ARGON2_PEPPER: z.string().min(32),
    CORS_ORIGINS: z.string().transform((s) => s.split(',')),

    // Apply pending database migrations at startup. Defaults to on outside production.
    DB_AUTO_MIGRATE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    // Longest a SIGTERM/SIGINT shutdown may take before the process exits anyway.
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(25_000),
    // Refresh-token cookie. COOKIE_SECURE defaults to true in production.
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    // Empty means unset, so compose files can pass ${COOKIE_DOMAIN:-} through.
    COOKIE_DOMAIN: z
      .string()
      .optional()
      .transform((v) => v || undefined),
    // Proxies in front of the API (KI-54): a hop count such as 1, or Express subnets. Unset: none,
    // so X-Forwarded-For and CDN country headers are ignored. See shared/net/trust-proxy.ts.
    TRUST_PROXY: z
      .string()
      .optional()
      .transform((v, ctx) => {
        try {
          return parseTrustProxy(v);
        } catch (error) {
          ctx.addIssue({ code: 'custom', message: (error as Error).message });
          return z.NEVER;
        }
      }),
    RATE_LIMIT_RPM: z.coerce.number().int().positive().default(60000),
    // Per-project RUM events per minute; defaults to 2 × RATE_LIMIT_RPM.
    RUM_RATE_LIMIT_RPM: z.coerce.number().int().positive().optional(),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    API_BASE_URL: z.string().url().default('http://localhost:3000'),
    FRONTEND_URL: z.string().url().default('http://localhost:3001'),

    // Outbound email (password reset, email verification). SMTP_URL like
    // smtps://user:pass@smtp.example.com:465. Unset: emails are written to the server log
    // outside production; in production they are not sent (see shared/net/mailer.ts).
    SMTP_URL: z
      .string()
      .url()
      .optional()
      .transform((v) => v || undefined),
    MAIL_FROM: z.string().min(3).default('ApexMonitor <no-reply@localhost>'),
    // IP → country database (MaxMind DB format: DB-IP Lite or GeoLite2 Country). Unset or missing:
    // API requests get no country. `npm run geoip:update` downloads DB-IP Lite to data/geoip/.
    GEOIP_DB_PATH: z
      .string()
      .optional()
      .transform((v) => v || undefined),
    // Sign-in, sign-up and password-reset attempts per minute, per client IP and per email.
    AUTH_RATE_LIMIT_RPM: z.coerce.number().int().positive().default(20),

    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_REDIRECT_URI: z.string().url().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GITHUB_REDIRECT_URI: z.string().url().optional(),

    // PhonePe. Billing is enabled only when merchant id and salt key are both set; there are
    // no built-in sandbox credentials. PHONEPE_ENV picks the gateway endpoint.
    PHONEPE_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
    PHONEPE_MERCHANT_ID: blankAsUnset(z.string().min(1).optional()),
    PHONEPE_SALT_KEY: blankAsUnset(z.string().min(1).optional()),
    PHONEPE_SALT_INDEX: z.coerce.number().int().positive().default(1),
    // PhonePe PG v2 (AutoPay mandates): OAuth client credentials from the PhonePe Business
    // Dashboard (Developer Settings), and the username/password set for its webhook.
    PHONEPE_CLIENT_ID: blankAsUnset(z.string().min(1).optional()),
    PHONEPE_CLIENT_SECRET: blankAsUnset(z.string().min(1).optional()),
    PHONEPE_CLIENT_VERSION: z.coerce.number().int().positive().default(1),
    PHONEPE_WEBHOOK_USERNAME: blankAsUnset(z.string().min(1).optional()),
    PHONEPE_WEBHOOK_PASSWORD: blankAsUnset(z.string().min(1).optional()),

    // Optional AI summary of an incident analysis (Claude). Off unless set; the dashboard then
    // offers "Summarise with AI", and only aggregated counts are sent (no IPs, user agents or bodies).
    ANTHROPIC_API_KEY: blankAsUnset(z.string().min(1).optional()),
    AI_ANALYSIS_MODEL: blankAsUnset(z.string().min(1).default('claude-opus-5-5')),

    // Seller details printed on invoices. With a GSTIN the invoice is a tax invoice and the
    // price (GST included) is split into taxable value and CGST+SGST or IGST.
    BILLING_SELLER_NAME: blankAsUnset(z.string().min(1).default('ApexMonitor')),
    BILLING_SELLER_ADDRESS: blankAsUnset(z.string().optional()),
    BILLING_SELLER_GSTIN: blankAsUnset(
      z
        .string()
        .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'not a GSTIN')
        .optional(),
    ),
    BILLING_SELLER_STATE_CODE: blankAsUnset(
      z
        .string()
        .regex(/^\d{2}$/, 'two-digit GST state code')
        .optional(),
    ),
    BILLING_INVOICE_PREFIX: z
      .string()
      .regex(/^[A-Z]{1,3}$/)
      .default('AM'),
  })
  .refine(
    (c) =>
      [c.PHONEPE_CLIENT_ID, c.PHONEPE_CLIENT_SECRET, c.PHONEPE_WEBHOOK_USERNAME, c.PHONEPE_WEBHOOK_PASSWORD].filter(Boolean).length % 4 ===
      0,
    {
      message:
        'Set PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET, PHONEPE_WEBHOOK_USERNAME and PHONEPE_WEBHOOK_PASSWORD together to enable AutoPay, or none',
      path: ['PHONEPE_CLIENT_ID'],
    },
  )
  .refine((c) => !c.BILLING_SELLER_GSTIN || c.BILLING_SELLER_STATE_CODE === c.BILLING_SELLER_GSTIN.slice(0, 2), {
    message: 'BILLING_SELLER_STATE_CODE must be set and match the first two digits of BILLING_SELLER_GSTIN',
    path: ['BILLING_SELLER_STATE_CODE'],
  })
  .refine((c) => Boolean(c.PHONEPE_MERCHANT_ID) === Boolean(c.PHONEPE_SALT_KEY), {
    message: 'Set both PHONEPE_MERCHANT_ID and PHONEPE_SALT_KEY to enable billing, or neither to disable it',
    path: ['PHONEPE_SALT_KEY'],
  })
  .refine((c) => c.NODE_ENV !== 'production' || !c.PHONEPE_MERCHANT_ID || c.PHONEPE_ENV === 'production', {
    message: 'PHONEPE_ENV must be "production" when billing is enabled with NODE_ENV=production',
    path: ['PHONEPE_ENV'],
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.PHONEPE_MERCHANT_ID !== PHONEPE_SANDBOX_MERCHANT_ID, {
    message: 'The public PhonePe sandbox merchant id cannot be used with NODE_ENV=production',
    path: ['PHONEPE_MERCHANT_ID'],
  });

const parsed = ConfigSchema.refine((c) => c.COOKIE_SAMESITE !== 'none' || c.COOKIE_SECURE !== false, {
  message: 'COOKIE_SAMESITE=none requires secure cookies (browsers reject it otherwise)',
  path: ['COOKIE_SAMESITE'],
})
  .transform((c) => ({
    ...c,
    DB_AUTO_MIGRATE: c.DB_AUTO_MIGRATE ?? c.NODE_ENV !== 'production',
    COOKIE_SECURE: c.COOKIE_SECURE ?? (c.NODE_ENV === 'production' || c.COOKIE_SAMESITE === 'none'),
  }))
  .safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:', JSON.stringify(parsed.error.format(), null, 2));
  process.exit(1);
}

export const config = parsed.data;
export type Config = z.infer<typeof ConfigSchema>;

/** True when PhonePe credentials are configured. */
export const isBillingEnabled = (): boolean => Boolean(config.PHONEPE_MERCHANT_ID && config.PHONEPE_SALT_KEY);

/** True when PhonePe v2 credentials (AutoPay) and the webhook credentials are configured. */
export const isAutopayEnabled = (): boolean => Boolean(config.PHONEPE_CLIENT_ID && config.PHONEPE_CLIENT_SECRET);
