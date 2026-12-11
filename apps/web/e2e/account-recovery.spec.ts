import { expect, test } from '@playwright/test';
import { latestEmailLink, loginViaUi, registerViaUi, uniqueEmail } from './helpers';

test.describe('account recovery and email verification', () => {
  test('forgot password → email link → new password → sign in with it', async ({ page, context }) => {
    const email = await registerViaUi(page, uniqueEmail('reset'));
    await context.clearCookies();

    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('main').getByRole('status')).toContainText('a reset link is on its way');

    await page.goto(await latestEmailLink(email, 'reset-password'));
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();

    // client-side checks before anything is sent
    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('at least 8 characters');
    await page.getByLabel('New password', { exact: true }).fill('A-brand-new-password-7');
    await page.getByLabel('Confirm new password').fill('A-different-password-7');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('don’t match');

    await page.getByLabel('Confirm new password').fill('A-brand-new-password-7');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
    const usedLink = page.url();

    // the old password no longer works; the new one does
    await page.getByRole('link', { name: 'Sign in' }).click();
    await loginViaUi(page, email);
    await expect(page.getByText('Invalid email or password')).toBeVisible();
    await page.getByPlaceholder('••••••••').fill('A-brand-new-password-7');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/overview$/);

    // the link worked once
    await page.goto(usedLink);
    await expect(page.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Get a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  test('a reset link without a token or with a made-up one explains what to do', async ({ page }) => {
    await page.goto('/reset-password');
    await expect(page.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible();
    await page.goto('/reset-password?token=' + 'x'.repeat(43));
    await expect(page.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible();
  });

  test('forgot password for an unknown email looks the same as for a real one', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill(uniqueEmail('nobody'));
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('main').getByRole('status')).toContainText('a reset link is on its way');
  });

  test('sign-up sends a confirmation link; following it marks the email verified in Settings', async ({ page }) => {
    const email = await registerViaUi(page, uniqueEmail('verify'));
    await page.goto('/settings');
    await expect(page.getByText('Not verified')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send confirmation email' })).toBeVisible();

    await page.goto(await latestEmailLink(email, 'verify-email'));
    await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to the dashboard' }).click();
    await expect(page).toHaveURL(/\/overview$/);

    await page.goto('/settings');
    await expect(page.getByText('Verified', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send confirmation email' })).toHaveCount(0);
  });

  test('an invalid confirmation link says so and points to Settings', async ({ page }) => {
    await page.goto('/verify-email?token=' + 'y'.repeat(43));
    await expect(page.getByRole('heading', { name: 'We couldn’t confirm your email' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('invalid, has expired or was already used');
  });
});
