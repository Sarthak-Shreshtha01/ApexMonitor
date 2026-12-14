import { expect, test } from '@playwright/test';
import { API_URL, registerViaUi } from './helpers';

const ORIGIN = 'https://shop.example';

// KI-45: web analytics can be set up entirely from the dashboard.
test('create a browser key, send a page view with it, see it counted, revoke it', async ({ page }) => {
  await registerViaUi(page);

  // With no data, Web Analytics explains how to start and links to the keys page.
  await page.goto('/analytics');
  const setup = page.getByRole('region', { name: 'Set up web analytics' });
  await expect(setup).toBeVisible();
  await setup.getByRole('link', { name: 'Create a browser key' }).click();
  await expect(page).toHaveURL(/\/keys$/);

  const rum = page.getByRole('region', { name: 'Browser (RUM) keys' });
  await expect(rum.getByText('No browser keys yet.')).toBeVisible();
  await rum.getByLabel('Label').fill('Storefront');
  await rum.getByLabel('Allowed origins').fill(ORIGIN);
  await rum.getByRole('button', { name: 'Generate browser key' }).click();

  // The key is shown once, inside a ready-to-paste snippet.
  const created = rum.getByRole('status');
  const key = (await created.locator('code', { hasText: /^rum_/ }).textContent())?.trim() ?? '';
  expect(key).toMatch(/^rum_[A-Za-z0-9_-]+$/);
  await expect(created.locator('pre')).toContainText('createBrowserRumClient');
  await expect(created.locator('pre')).toContainText(key);
  await expect(rum.getByRole('row', { name: /Storefront/ })).toContainText(ORIGIN);

  // With a key but no page views yet, the page no longer asks to create a key.
  await page.goto('/analytics');
  const quiet = page.getByRole('region', { name: /No page views in the last/ });
  await expect(quiet).toContainText('never sent data');
  await expect(page.getByRole('region', { name: 'Set up web analytics' })).toHaveCount(0);

  const send = () =>
    page.request.post(`${API_URL}/api/v1/rum`, {
      headers: { 'x-rum-key': key, origin: ORIGIN },
      data: { events: [{ type: 'page_view', path: '/pricing', timestamp: new Date().toISOString(), sessionId: 's1' }] },
    });
  expect((await send()).status()).toBe(202);

  await page.goto('/analytics');
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('region', { name: 'Set up web analytics' })).toHaveCount(0, { timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByRole('cell', { name: '/pricing' })).toBeVisible();

  await page.goto('/keys');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Revoke browser key Storefront' }).click();
  await expect(page.getByRole('region', { name: 'Browser (RUM) keys' }).getByText('No browser keys yet.')).toBeVisible();
  expect((await send()).status()).toBe(401);
});
