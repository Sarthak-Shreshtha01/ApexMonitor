import { expect, test } from '@playwright/test';
import { createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

// KI-51: the product says only what it does, in its own name.
test('landing and sign-in pages make no claims the product cannot back up', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('ApexMonitor: self-hostable API and web monitoring');
  const body = page.locator('body');
  for (const claim of [
    /multi-cluster/i,
    /gRPC/,
    /1s resolution/i,
    /zero-config distributed traces/i,
    /postgres\.select/,
    /hardware-accelerated/i,
  ]) {
    await expect(body).not.toContainText(claim);
  }
  await expect(page.getByText(/sample data/i).first()).toBeAttached();
  await expect(page.getByRole('contentinfo')).toContainText('Built by Sarthak Shreshtha');

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to ApexMonitor' })).toBeVisible();
  await expect(page.getByText(/observatory/i)).toHaveCount(0);
  await page.goto('/register');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByText(/observatory/i)).toHaveCount(0);
});

test('a development server issues pk_test_ keys and dates spell out the month', async ({ page }) => {
  await registerViaUi(page);
  await expect(page.getByText('Made By')).toHaveCount(0);
  const projectName = `Copy ${Date.now()}`;
  const key = await createProjectAndKeyViaUi(page, projectName);
  expect(key).toMatch(/^pk_test_/);

  await ingest(page.request, key, [{ endpoint: '/copy/check', method: 'GET', statusCode: 200, latencyMs: 12 }]);
  await selectProject(page, projectName);
  await page.goto('/logs');
  // e.g. "10 Dec 2026, 12:44:05" or "Dec 10, 2026, 12:44:05 PM", never "10/12/2026".
  const row = page.getByText('/copy/check').first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  const text = await page.locator('main').innerText();
  expect(text).toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
  expect(text).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/);
});

test('the landing page has the site navigation and a way to sign in', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation').first();
  await expect(nav.getByRole('link', { name: /sign in|log in/i }).first()).toBeVisible();
  await nav.getByRole('link', { name: 'Pricing' }).first().click();
  await expect(page).toHaveURL(/#pricing$/);
});
