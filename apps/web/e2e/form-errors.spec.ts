import { expect, test } from '@playwright/test';
import { PASSWORD, registerViaUi, uniqueEmail } from './helpers';

// KI-47: forms say what went wrong, next to the field it concerns.
test.describe('form errors', () => {
  test('sign-up shows the API field error next to the field', async ({ page }) => {
    await page.goto('/register');
    await page.getByLabel('Full Name').fill('E2E User');
    // The browser accepts a dotless domain; the API does not.
    await page.getByLabel('Work Email').fill(`e2e-${Date.now()}@localhost`);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveText('Please fix the highlighted fields.');
    await expect(page.getByLabel('Work Email')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Email must be a valid email address.')).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);
  });

  test('sign-up with a taken email says so in words', async ({ page, browser }) => {
    const email = await registerViaUi(page);
    const other = await (await browser.newContext()).newPage();
    await other.goto('/register');
    await other.getByLabel('Full Name').fill('E2E User');
    await other.getByLabel('Work Email').fill(email);
    await other.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await other.getByRole('button', { name: 'Create Account' }).click();
    await expect(other.getByRole('alert').filter({ hasText: /\S/ })).toHaveText('An account with this email already exists.');
  });

  test('sign-up checks password length before sending', async ({ page }) => {
    await page.goto('/register');
    await page.getByLabel('Full Name').fill('E2E User');
    await page.getByLabel('Work Email').fill(uniqueEmail('short'));
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveJSProperty('validity.tooShort', true);
    await expect(page.getByText('At least 8 characters.')).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);
  });

  test('an API key needs a label; the dialog stays open instead of silently doing nothing', async ({ page }) => {
    await registerViaUi(page);
    await page.goto('/keys');
    await page.getByRole('button', { name: 'Generate New Key' }).first().click();
    const dialog = page.getByRole('heading', { name: 'Generate API Key' });
    await expect(dialog).toBeVisible();
    await page.getByRole('button', { name: 'Generate Key' }).click();
    await expect(page.getByLabel('Key Label')).toHaveJSProperty('validity.valueMissing', true);
    await expect(dialog).toBeVisible();
  });
});
