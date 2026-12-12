import { expect, test } from '@playwright/test';
import { registerViaUi } from './helpers';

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
