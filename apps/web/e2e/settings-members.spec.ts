import { expect, test } from '@playwright/test';
import { API_URL, PASSWORD, confirmEmailViaLink, latestEmailLink, registerViaUi, uniqueEmail } from './helpers';

// KI-52 / KI-7: Settings only offers member changes the API will accept, and says why when it won't.
test('the only owner cannot be demoted or removed; other members can be managed', async ({ page, request }) => {
  const ownerEmail = await registerViaUi(page);
  await confirmEmailViaLink(page, ownerEmail); // adding members needs a confirmed account
  await page.goto('/settings');

  const myRole = page.getByRole('combobox', { name: /^Role for E2E User/ });
  await expect(myRole).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Remove E2E User' })).toBeDisabled();
  await expect(page.getByText('A project needs at least one owner.').first()).toBeVisible();

  // Anyone can be invited by email, with or without an account; they join by accepting.
  await page.getByRole('button', { name: 'Invite member' }).click();
  const dialog = page.getByRole('dialog');
  const devEmail = uniqueEmail('dev');
  await dialog.getByLabel('Email address').fill(devEmail);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${devEmail}`)).toBeVisible();

  // The invitee signs up and accepts the emailed link (through the API here; the browser flow
  // is covered in two-factor-invite.spec.ts). Its own request context: page.request shares the
  // browser's cookies, and signing up there would replace the owner's session.
  const reg = await request.post(`${API_URL}/api/v1/auth/register`, {
    data: { email: devEmail, password: PASSWORD, name: 'Dev Member' },
  });
  expect(reg.status()).toBe(201);
  const token = new URLSearchParams((await latestEmailLink(devEmail, 'invite')).split('?')[1]).get('token');
  const accepted = await request.post(`${API_URL}/api/v1/invitations/accept`, {
    headers: { authorization: `Bearer ${(await reg.json()).data.accessToken}` },
    data: { token },
  });
  expect(accepted.status()).toBe(200);
  await page.reload();

  const devRole = page.getByRole('combobox', { name: 'Role for Dev Member' });
  await expect(devRole).toBeEnabled();
  await devRole.selectOption('owner');
  // Two owners now, but I pay for the project (KI-7): I stay an owner until billing moves.
  await expect(myRole).toBeDisabled();
  await expect(page.getByText('Pays for this project.').first()).toBeVisible();
  await expect(devRole).toBeEnabled();

  // Move the bill to the other owner: now they are locked and I can step down.
  const billedTo = page.getByLabel('Billed to');
  await billedTo.selectOption({ label: 'Dev Member' });
  await page.getByRole('button', { name: 'Move billing' }).click();
  await expect(page.getByText('Now billed to Dev Member.')).toBeVisible();
  await expect(myRole).toBeEnabled();
  await expect(devRole).toBeDisabled();

  // Any owner can take the bill back onto their own plan.
  await page.getByLabel('Billed to').selectOption({ label: 'E2E User (you)' });
  await page.getByRole('button', { name: 'Move billing' }).click();
  await expect(page.getByText('Now billed to you.')).toBeVisible();
  await expect(devRole).toBeEnabled();
  await devRole.selectOption('developer');
  await expect(myRole).toBeDisabled();

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Remove Dev Member' }).click();
  await expect(page.getByRole('combobox', { name: 'Role for Dev Member' })).toHaveCount(0);
});

test('an owner renames the project and the new name shows everywhere', async ({ page }) => {
  await registerViaUi(page);
  await page.goto('/settings');

  const name = page.getByLabel('Project name');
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
  await expect(page.getByLabel('Project name')).toHaveValue(newName);
});
