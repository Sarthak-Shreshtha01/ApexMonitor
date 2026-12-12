import { expect, test } from '@playwright/test';
import { API_URL, PASSWORD, confirmEmailViaLink, registerViaUi, uniqueEmail } from './helpers';

// KI-52: Settings only offers member changes the API will accept, and says why when it won't.
test('the only owner cannot be demoted or removed; other members can be managed', async ({ page }) => {
  const ownerEmail = await registerViaUi(page);
  await confirmEmailViaLink(page, ownerEmail); // adding members needs a confirmed account
  await page.goto('/settings');

  const myRole = page.getByRole('combobox', { name: /^Role for E2E User/ });
  await expect(myRole).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Remove E2E User' })).toBeDisabled();
  await expect(page.getByText('A project needs at least one owner.').first()).toBeVisible();

  // Unknown email: the API's reason, not "Request failed with status code 404".
  await page.getByRole('button', { name: 'Add Member' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email Address').fill(uniqueEmail('nobody'));
  await dialog
    .getByRole('button', { name: /add|invite/i })
    .last()
    .click();
  await expect(page.getByText('No user with that email or id exists.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // A second, existing user.
  const devEmail = uniqueEmail('dev');
  const reg = await page.request.post(`${API_URL}/api/v1/auth/register`, {
    data: { email: devEmail, password: PASSWORD, name: 'Dev Member' },
  });
  expect(reg.status()).toBe(201);
  await page.getByRole('button', { name: 'Add Member' }).click();
  await page.getByRole('dialog').getByLabel('Email Address').fill(devEmail);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /add|invite/i })
    .last()
    .click();

  const devRole = page.getByRole('combobox', { name: 'Role for Dev Member' });
  await expect(devRole).toBeEnabled();
  await devRole.selectOption('owner');
  // Two owners now: either may be demoted.
  await expect(myRole).toBeEnabled();
  await devRole.selectOption('developer');
  await expect(myRole).toBeDisabled();

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Remove Dev Member' }).click();
  await expect(page.getByRole('combobox', { name: 'Role for Dev Member' })).toHaveCount(0);
});

test('an owner renames the project and the new name shows everywhere', async ({ page }) => {
  await registerViaUi(page);
  await page.goto('/settings');

  const name = page.getByLabel('Project Name');
  const rename = page.getByRole('button', { name: 'Rename' });
  await expect(rename).toBeDisabled(); // unchanged
  await name.fill('x');
  await expect(rename).toBeDisabled();
  await expect(page.getByText('At least 2 characters.')).toBeVisible();

  const newName = `Renamed ${Date.now()}`;
  await name.fill(newName);
  await rename.click();
  await expect(page.getByText('Renamed.')).toBeVisible();
  // The header's project switcher follows without a reload, and the name survives one.
  await expect(page.getByRole('banner').getByRole('combobox').locator('option:checked')).toHaveText(newName);
  await page.reload();
  await expect(page.getByLabel('Project Name')).toHaveValue(newName);
});
