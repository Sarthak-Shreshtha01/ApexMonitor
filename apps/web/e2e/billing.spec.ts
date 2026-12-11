import { expect, test } from '@playwright/test';
import { registerViaUi } from './helpers';

test('billing shows the real plan and limits, with no payment handle (KI-46)', async ({ page }) => {
  const thirdParty: string[] = [];
  page.on('request', (req) => {
    if (/qrserver|upi:/i.test(req.url())) thirdParty.push(req.url());
  });

  await registerViaUi(page);
  await page.goto('/billing');

  const plan = page.getByRole('region', { name: 'Current plan' });
  await expect(plan).toBeVisible();
  await expect(plan.getByText('Free', { exact: true })).toBeVisible();
  await expect(plan.getByText(/req\/min/)).toBeVisible();
  // KI-53: the retention shown is the one the database enforces.
  await expect(plan.getByText('Request log retention')).toBeVisible();
  await expect(plan.getByText('90 days')).toBeVisible();

  await expect(page.getByText(/support via qr/i)).toHaveCount(0);
  await expect(page.getByText(/@ibl|upi/i)).toHaveCount(0);
  expect(thirdParty).toEqual([]);
});

test('landing pricing only offers what exists: free during beta (KI-46)', async ({ page }) => {
  await page.goto('/');
  const pricing = page.getByRole('region', { name: 'Pricing' });
  await expect(pricing.getByText('Free during beta')).toBeVisible();
  await expect(pricing.getByText(/\$49|Enterprise|Contact Sales/)).toHaveCount(0);
  await pricing.getByRole('link', { name: 'Get started free' }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test('a Pro plan shows when its paid period ends (KI-7)', async ({ page }) => {
  await registerViaUi(page);
  // Paid plans can't be bought from the dashboard yet, so the API's answer is stubbed here;
  // the period itself is covered by the server's billing integration test.
  await page.route('**/api/v1/projects', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.projects = body.data.projects.map((p: object) => ({ ...p, plan: 'pro', planExpiresAt: '2027-01-10T12:00:00.000Z' }));
    await route.fulfill({ response, json: body });
  });
  await page.goto('/billing');
  const plan = page.getByRole('region', { name: 'Current plan' });
  await expect(plan.getByText('Pro', { exact: true })).toBeVisible();
  await expect(plan.getByText(/Paid until .*2027/)).toBeVisible();
});
