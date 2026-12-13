import { APIRequestContext, expect, Page } from '@playwright/test';
import { API_URL } from '../playwright.config';

export { API_URL };

export const PASSWORD = 'Correct-Horse-9-battery';

export function uniqueEmail(prefix = 'e2e'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
}

/** Fills in the sign-up form and waits for the overview. */
export async function registerViaUi(page: Page, email = uniqueEmail()): Promise<string> {
  await page.goto('/register');
  await page.getByPlaceholder('John Doe').fill('E2E User');
  await page.getByPlaceholder('name@company.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(PASSWORD);
  await page.getByRole('button', { name: /create account|sign up|register/i }).click();
  await expect(page).toHaveURL(/\/overview$/);
  return email;
}

export async function loginViaUi(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email Address').fill(email);
  await page.getByPlaceholder('••••••••').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
}

/** Creates a project and an ingest key through the Keys page; returns the plaintext key. */
export async function createProjectAndKeyViaUi(page: Page, projectName: string, keyLabel = 'e2e key'): Promise<string> {
  await page.goto('/keys');
  await page.getByRole('button', { name: 'New Project' }).click();
  await page.getByPlaceholder('Production-Alpha').fill(projectName);
  await page.getByRole('button', { name: 'Create Project' }).click();

  const section = page.locator('section', { has: page.getByRole('heading', { name: projectName, exact: false }) }).last();
  await section.getByRole('button', { name: 'Generate New Key' }).click();
  await page.getByPlaceholder('Main Gateway Primary').fill(keyLabel);
  await page.getByRole('button', { name: 'Generate Key' }).click();

  // The plaintext is shown once, right after generation.
  // Each key is rendered twice (mobile and desktop layouts); use the one on screen.
  const plaintext = section.locator('code:visible', { hasText: /^pk_/ }).first();
  await expect(plaintext).toBeVisible();
  const key = (await plaintext.textContent())?.trim() ?? '';
  expect(key).toMatch(/^pk_(live|test)_[A-Za-z0-9_-]+$/);
  return key;
}

/** Picks the active project in the navbar switcher. */
export async function selectProject(page: Page, projectName: string): Promise<void> {
  const switcher = page.getByRole('banner').getByRole('combobox');
  await switcher.selectOption({ label: projectName });
  await expect(switcher.locator('option:checked')).toHaveText(projectName);
}

export interface FakeRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  endpoint: string;
  statusCode?: number;
  latencyMs?: number;
}

/** Sends a batch of request logs to the ingest API, the way an SDK would. */
export async function ingest(request: APIRequestContext, apiKey: string, logs: FakeRequest[]): Promise<void> {
  const now = new Date().toISOString();
  const res = await request.post(`${API_URL}/api/v1/ingest`, {
    headers: { 'x-api-key': apiKey },
    data: {
      sdkVersion: '1.0.0',
      logs: logs.map((l) => ({
        method: l.method ?? 'GET',
        endpoint: l.endpoint,
        statusCode: l.statusCode ?? 200,
        latencyMs: l.latencyMs ?? 42,
        ip: '203.0.113.7',
        userAgent: 'e2e',
        timestamp: now,
      })),
    },
  });
  expect(res.status(), await res.text()).toBe(202);
}

/**
 * The link in the newest account email queued for `to` (read from the API's outbox in the
 * isolated e2e database: the e2e server has no SMTP and only logs emails).
 */
export async function latestEmailLink(to: string, page: 'reset-password' | 'verify-email' | 'invite'): Promise<string> {
  const { Client } = await import('pg');
  const db = new Client({
    connectionString: process.env.E2E_PG_URI ?? 'postgresql://pulse:pulse_dev_password@127.0.0.1:9999/apexmonitor_e2e',
  });
  await db.connect();
  try {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const { rows } = await db.query(
        `SELECT payload->>'text' AS text FROM outbox
          WHERE topic = 'email.send' AND payload->>'to' = $1 AND payload->>'text' LIKE $2
          ORDER BY id DESC LIMIT 1`,
        [to, `%/${page}?token=%`],
      );
      const match = rows[0] && new RegExp(`https?://[^\\s]+/${page}\\?token=[A-Za-z0-9_-]+`).exec(rows[0].text);
      if (match) return new URL(match[0]).pathname + new URL(match[0]).search;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no ${page} email for ${to}`);
  } finally {
    await db.end();
  }
}

/**
 * Confirms `email` the way a user does: opens the link from the confirmation email. Needed before
 * outbound features (alert channels, adding members, paying), which unconfirmed accounts can't use.
 */
export async function confirmEmailViaLink(page: Page, email: string): Promise<void> {
  const link = await latestEmailLink(email, 'verify-email');
  await page.goto(link);
  await expect(page.getByText('Thanks, your email address is confirmed.')).toBeVisible();
}

/** The current 6-digit TOTP code for a base32 secret (RFC 6238), as an authenticator app shows it. */
export async function totpNow(secret: string, offsetSteps = 0): Promise<string> {
  const crypto = await import('node:crypto');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/\s/g, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offsetSteps));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
