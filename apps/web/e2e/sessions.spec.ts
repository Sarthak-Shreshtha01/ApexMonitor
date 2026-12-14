import { expect, test } from '@playwright/test';
import { loginViaUi, registerViaUi } from './helpers';

test('sessions: a second browser is listed, and "sign out everywhere else" really signs it out', async ({ page, browser }) => {
  const email = await registerViaUi(page);

  // The same account signed in on another device.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await otherPage.goto('/login');
  await loginViaUi(otherPage, email);
  await expect(otherPage).toHaveURL(/\/overview/);

  await page.goto('/settings');
  const panel = page.getByRole('region', { name: "Where you're signed in" });
  const devices = panel.getByRole('list', { name: 'Signed-in devices' }).getByRole('listitem');
  await expect(devices).toHaveCount(2);
  await expect(panel.getByText('This browser')).toHaveCount(1);

  await panel.getByRole('button', { name: 'Sign out everywhere else' }).click();
  await expect(panel.getByRole('status')).toHaveText('Signed out 1 other device.');
  await expect(devices).toHaveCount(1);

  // The other device is sent to sign-in once its page talks to the API again.
  await otherPage.reload();
  await expect(otherPage).toHaveURL(/\/login/);
  await other.close();

  // This browser is still signed in.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});
