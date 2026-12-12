import { expect, test } from '@playwright/test';

test('the public status page shows each component without signing in', async ({ page }) => {
  await page.goto('/status');
  await expect(page.getByRole('heading', { name: 'ApexMonitor status' })).toBeVisible();
  const components = page.getByRole('list', { name: 'Components' });
  for (const name of ['Dashboard and API', 'Data ingestion', 'Alert evaluation', 'Alert notifications']) {
    await expect(components.getByText(name)).toBeVisible();
  }
  await expect(components.getByText('Dashboard and API').locator('..')).toContainText('Operational');
});

test('the status page reports an outage when the API does not answer', async ({ page }) => {
  await page.route('**/status', (route) => (route.request().resourceType() === 'fetch' ? route.abort() : route.continue()));
  await page.goto('/status');
  await expect(page.getByRole('status')).toContainText('The API is not answering', { timeout: 15_000 });
});
