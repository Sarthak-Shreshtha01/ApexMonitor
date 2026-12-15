import { expect, test } from '@playwright/test';
import { createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

test('endpoints list → endpoint page → errors inbox → activity', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Endpoints ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName, 'endpoints key');
  await selectProject(page, projectName);

  await ingest(page.request, apiKey, [
    { method: 'POST', endpoint: '/api/payments', statusCode: 200, latencyMs: 120 },
    { method: 'POST', endpoint: '/api/payments', statusCode: 502, latencyMs: 900 },
    { method: 'POST', endpoint: '/api/payments', statusCode: 502, latencyMs: 700 },
    { endpoint: '/api/catalog', latencyMs: 30 },
  ]);

  // Aggregates are written by a queue worker, so poll until both endpoints are listed.
  await page.goto('/endpoints');
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: '2 endpoints' })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });

  await page.getByLabel('Filter endpoints').fill('pay');
  await expect(page.getByRole('link', { name: /\/api\/catalog/ })).toHaveCount(0);
  await page.getByRole('link', { name: /POST\s*\/api\/payments/ }).click();

  await expect(page).toHaveURL(/\/endpoints\/view\?method=POST&path=%2Fapi%2Fpayments/);
  await expect(page.getByRole('heading', { name: 'POST /api/payments' })).toBeVisible();
  const codes = page.getByRole('list', { name: 'Status codes' });
  await expect(codes).toContainText('502 Bad Gateway');
  await expect(codes).toContainText('200 OK');
  await expect(page.getByRole('table', { name: 'Recent errors' }).getByRole('row')).toHaveCount(3); // header + 2

  // A sampled request opens its request page, which links back here.
  await page.getByRole('table', { name: 'Slowest requests' }).getByRole('link').first().click();
  await expect(page).toHaveURL(/\/requests\/[^/]+$/);
  await page.getByRole('link', { name: 'Endpoint details' }).click();
  await expect(page.getByRole('heading', { name: 'POST /api/payments' })).toBeVisible();

  await page.getByRole('link', { name: 'Errors', exact: true }).first().click();
  await expect(page).toHaveURL(/\/errors$/);
  const groups = page.getByRole('list', { name: 'Error groups' });
  await expect(groups.getByRole('listitem')).toHaveCount(1);
  await expect(groups).toContainText('502 Bad Gateway');
  await expect(groups).toContainText('New');
  await page.getByRole('button', { name: 'Client (4xx)' }).click();
  await expect(page.getByText('No group matches this filter.')).toBeVisible();

  // The owner sees who created the key.
  await page.goto('/activity');
  await expect(page.getByRole('list', { name: 'Activity' })).toContainText('created the API key “endpoints key”');
  await page.getByRole('button', { name: 'Team' }).click();
  await expect(page.getByText('Nothing of this kind yet.')).toBeVisible();
});
