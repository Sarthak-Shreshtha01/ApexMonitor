import { expect, test } from '@playwright/test';
import { createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

test('create an SLO, see its budget, then jump to an endpoint with ⌘K', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `SLOs ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName, 'slo key');
  await selectProject(page, projectName);
  await ingest(page.request, apiKey, [
    { method: 'POST', endpoint: '/api/checkout', statusCode: 200, latencyMs: 80 },
    { method: 'POST', endpoint: '/api/checkout', statusCode: 200, latencyMs: 90 },
    { method: 'POST', endpoint: '/api/checkout', statusCode: 200, latencyMs: 95 },
    { method: 'POST', endpoint: '/api/checkout', statusCode: 503, latencyMs: 900 },
  ]);

  await page.goto('/slos');
  await expect(page.getByText('No objectives yet.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'New objective' }).click();
  const form = page.getByRole('form', { name: 'New objective' });
  await form.getByLabel('Name').fill('Checkout works');
  await form.getByLabel('Method').selectOption('POST');
  await form.getByLabel(/Endpoint/).fill('/api/checkout');
  await form.getByLabel('Target (%)').fill('99');
  await expect(form).toContainText('10 bad requests per 1,000');
  await form.getByRole('button', { name: 'Create objective' }).click();

  const list = page.getByRole('list', { name: 'Objectives' });
  await expect(list).toContainText('Checkout works');
  // Aggregation is asynchronous; one 503 in four spends the whole budget.
  await expect(async () => {
    await page.reload();
    await expect(list).toContainText('Breached', { timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await expect(list).toContainText('75.000%');

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('checkout');
  await expect(palette.getByRole('option', { name: /POST \/api\/checkout/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/endpoints\/view\?method=POST&path=%2Fapi%2Fcheckout/);
  await expect(palette).toBeHidden();

  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('error budget');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/slos$/);
});
