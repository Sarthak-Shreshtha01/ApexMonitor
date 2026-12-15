import { expect, test } from '@playwright/test';
import { confirmEmailViaLink, createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

test('incident analysis names the endpoint the failures come from, and links to its logs', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Analysis ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName, 'analysis key');
  await selectProject(page, projectName);
  await ingest(page.request, apiKey, [
    ...Array.from({ length: 6 }, () => ({ method: 'POST' as const, endpoint: '/api/pay', statusCode: 503, latencyMs: 900 })),
    ...Array.from({ length: 10 }, () => ({ method: 'GET' as const, endpoint: '/api/cart', statusCode: 200, latencyMs: 40 })),
  ]);

  const to = new Date(Date.now() + 2 * 60_000);
  const from = new Date(to.getTime() - 30 * 60_000);
  await expect(async () => {
    await page.goto(`/analysis?from=${from.toISOString()}&to=${to.toISOString()}`);
    await expect(page.getByRole('list', { name: 'Findings' })).toContainText('came from POST /api/pay', { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Incident analysis' })).toBeVisible();
  // No key on the e2e server: the AI button is absent and the page says why.
  await expect(page.getByRole('button', { name: 'Summarise with AI' })).toHaveCount(0);
  await expect(page.getByText('AI summaries are off on this server.')).toBeVisible();

  await page.getByRole('tab', { name: 'Status codes' }).click();
  await expect(page.getByRole('table', { name: 'Breakdown by status' })).toContainText('503');

  await page.getByRole('link', { name: 'Failed requests in this window' }).click();
  await expect(page).toHaveURL(/\/logs\?from=.*statusClass=error/);
  await expect(page.getByRole('button', { name: 'Use the timeframe instead' })).toBeVisible();
  await expect(page.locator('tbody')).toContainText('/api/pay');
  await expect(page.locator('tbody')).not.toContainText('/api/cart');
});

test('an SLO burn-rate rule with a dry-run remediation hook', async ({ page }) => {
  const email = await registerViaUi(page);
  await confirmEmailViaLink(page, email);
  await page.goto('/slos');
  await page.getByRole('button', { name: 'New objective' }).click();
  const form = page.getByRole('form', { name: 'New objective' });
  await form.getByLabel('Name').fill('API availability');
  await form.getByLabel('Target (%)').fill('99.5');
  await form.getByRole('button', { name: 'Create objective' }).click();
  await expect(page.getByRole('list', { name: 'Objectives' })).toContainText('API availability');

  await page.goto('/alerts');
  await page.getByLabel('Name').fill('Budget burning');
  await page.getByLabel('Metric').selectOption('slo_burn_rate');
  await expect(page.getByLabel('Fires when above')).toHaveValue('14.4');
  await expect(page.getByLabel('Endpoint (optional)')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Create rule' })).toBeDisabled(); // no objective chosen yet
  await page.getByLabel('Objective').selectOption({ label: 'API availability' });
  await page.getByLabel('Remediation webhook').fill('https://deploy.example.com/hooks/rollback');
  await expect(page.getByLabel(/Call it for real/)).not.toBeChecked();
  await page.getByRole('button', { name: 'Create rule' }).click();
  await expect(page.getByText('Rule saved.')).toBeVisible();
  await expect(page.getByText('SLO burn rate ≥ 14.4× over 1h and 6h on “API availability”, or its budget spent')).toBeVisible();
  await expect(page.getByText(/remediation in dry run, at most every 30 min/)).toBeVisible();
});
