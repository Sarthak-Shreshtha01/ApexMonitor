import { expect, test } from '@playwright/test';
import { registerViaUi } from './helpers';

test('billing shows the real plan and limits, with no hard-coded payment handle or QR code (KI-46)', async ({ page }) => {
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
  // Payments go through PhonePe AutoPay, never a UPI id or QR code printed on the page.
  await expect(page.getByText(/@(ibl|ybl|okaxis|oksbi|paytm)\b|upi:\/\//i)).toHaveCount(0);
  expect(thirdParty).toEqual([]);
});

test('landing pricing only offers what exists: Free and PRO at the real price (KI-46)', async ({ page }) => {
  await page.goto('/');
  const pricing = page.getByRole('region', { name: 'Pricing' });
  await expect(pricing.getByRole('heading', { name: 'Free', exact: true })).toBeVisible();
  await expect(pricing.getByRole('heading', { name: 'PRO', exact: true })).toBeVisible();
  await expect(pricing.getByText('₹2,999')).toBeVisible();
  await expect(pricing.getByText(/beta/i)).toHaveCount(0);
  await expect(pricing.getByText(/\$49|Enterprise|Contact Sales/)).toHaveCount(0);
  await pricing.getByRole('link', { name: 'Get started free' }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test('a Pro plan shows when its paid period ends (KI-7)', async ({ page }) => {
  await registerViaUi(page);
  // Buying PRO needs PhonePe, which the browser tests don't have, so the API's answer is
  // stubbed here; the period itself is covered by the server's billing integration tests.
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

test('billing: plan, subscription status, billing details and the invoice list', async ({ page }) => {
  await registerViaUi(page);
  await page.goto('/billing');
  const subscription = page.getByRole('region', { name: 'Subscription' });
  await expect(subscription.getByText('Free plan')).toBeVisible();
  await expect(subscription.getByText(/₹2,999\.00 per 30 days, GST included/)).toBeVisible();
  // This test server has no PhonePe AutoPay credentials.
  await expect(subscription.getByText("Payments aren't set up on this server yet.")).toBeVisible();

  const details = page.getByRole('region', { name: 'Billing details' });
  await details.getByLabel('Name or company').fill('Acme Software LLP');
  await details.getByLabel('GSTIN (optional)').fill('27aapfa1234b1z9');
  await expect(details.getByLabel('GST state code (optional)')).toHaveValue('27');
  await details.getByRole('button', { name: 'Save details' }).click();
  await expect(details.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('GSTIN (optional)')).toHaveValue('27AAPFA1234B1Z9');

  await details.getByLabel('GSTIN (optional)').fill('BAD');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(details.getByRole('alert')).toContainText(/GSTIN/);

  await expect(page.getByText('No invoices yet. One is issued for every payment.')).toBeVisible();
});

test('an invoice that is not yours shows a clear message', async ({ page }) => {
  await registerViaUi(page);
  await page.goto('/billing/invoices/AM/26-27/000001');
  await expect(page.getByText("This invoice doesn't exist or isn't yours.")).toBeVisible();
});
