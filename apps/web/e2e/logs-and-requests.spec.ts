import { expect, test } from '@playwright/test';
import { createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

test('logs list ingested requests, filter by status, and open one request', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Logs ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName, 'logs key');
  await selectProject(page, projectName);

  await ingest(page.request, apiKey, [
    { endpoint: '/api/catalog', latencyMs: 30 },
    { endpoint: '/api/cart', latencyMs: 45 },
    { method: 'POST', endpoint: '/api/payments', statusCode: 502, latencyMs: 310 },
  ]);

  await page.goto('/logs');
  // Raw logs are written by a queue worker, so poll until all three are in.
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Showing 3 of 3 logs')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });

  // A select filters at once, without "Apply filters".
  await page.getByLabel('Status').selectOption('5xx');
  await expect(page.getByText('Showing 1 of 1 log', { exact: true })).toBeVisible();
  const row = page.getByRole('row', { name: /\/api\/payments/ });
  await expect(row).toContainText('502');
  await expect(row).toContainText('POST');

  await row.click();
  await page.getByRole('link', { name: 'View request' }).click();
  await expect(page).toHaveURL(/\/requests\/[^/]+$/);
  const requestId = decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!);
  await expect(page.getByRole('heading', { name: /POST\s*\/api\/payments/ })).toBeVisible();
  await expect(page.getByText(requestId, { exact: true })).toBeVisible();
  await expect(page.getByText('502').first()).toBeVisible();
  // Only the measured request is shown, never invented app/DB/network spans (KI-25).
  await expect(page.getByText(/Database Query|Application Handler|Response Transfer|postgres/)).toHaveCount(0);

  // Back to the list it came from.
  await page.getByRole('link', { name: 'Back to logs' }).click();
  await expect(page).toHaveURL(/\/logs$/);

  // Links from before the rename still land in the right place.
  await page.goto(`/traces/${encodeURIComponent(requestId)}`);
  await expect(page).toHaveURL(/\/requests\/[^/]+$/);
  await page.goto('/traces');
  await expect(page).toHaveURL(/\/logs$/);
});

test('an unknown request id shows Request not found', async ({ page }) => {
  await registerViaUi(page);
  const lookup = page.waitForResponse((r) => r.url().includes('/api/v1/traces/00000000-0000-4000-8000-000000000000'));
  await page.goto('/requests/00000000-0000-4000-8000-000000000000');
  // The page must actually ask the API (it used to give up without a request).
  expect((await lookup).status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Request not found' })).toBeVisible();
});
