import { expect, test } from '@playwright/test';
import { confirmEmailViaLink, latestEmailLink, loginViaUi, PASSWORD, registerViaUi, totpNow, uniqueEmail } from './helpers';

test('two-factor sign-in: set up with an app code, then a password alone is not enough', async ({ page, browser }) => {
  const email = await registerViaUi(page);
  await page.goto('/settings');
  const panel = page.getByRole('region', { name: 'Two-factor sign-in' });
  await expect(panel.getByText('Off', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Set up' }).click();
  await expect(panel.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const secret = (await panel.locator('code').innerText()).trim();

  await panel.getByLabel('Code from the app').fill('000000');
  await panel.getByRole('button', { name: 'Turn on' }).click();
  await expect(panel.getByRole('alert')).toContainText('not right');

  await panel.getByLabel('Code from the app').fill(await totpNow(secret));
  await panel.getByRole('button', { name: 'Turn on' }).click();
  await expect(panel.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(10);
  const codes = (await panel.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').allInnerTexts()).map((c) => c.trim());
  expect(codes).toHaveLength(10);
  await panel.getByRole('button', { name: 'I saved them' }).click();
  await expect(panel.getByText('On', { exact: true })).toBeVisible();
  await expect(panel.getByText('10 recovery codes left')).toBeVisible();

  // A fresh browser: the password leads to the code step, not the dashboard.
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto('/login');
  await loginViaUi(p2, email);
  await expect(p2.getByRole('heading', { name: 'Two-factor sign-in' })).toBeVisible();
  await expect(p2).toHaveURL(/\/login/);
  await p2.getByLabel('Authentication code').fill('000000');
  await p2.getByRole('button', { name: 'Verify' }).click();
  await expect(p2.getByRole('form', { name: 'Two-factor code' }).getByRole('alert')).toContainText('not right');

  await p2.getByRole('button', { name: 'Use a recovery code' }).click();
  await p2.getByLabel('Recovery code').fill(codes[0]);
  await p2.getByRole('button', { name: 'Verify' }).click();
  await expect(p2).toHaveURL(/\/overview$/);
  await other.close();
});

test('invitations: an owner invites an address; the invitee signs up from the link and joins', async ({ page, browser }) => {
  const ownerEmail = await registerViaUi(page);
  // Inviting contacts someone: the owner confirms their own address first.
  await confirmEmailViaLink(page, ownerEmail);

  const invitee = uniqueEmail('invitee');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Invite member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a team member' });
  await dialog.getByLabel('Email address').fill(invitee);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${invitee}`)).toBeVisible();
  const pending = page.getByRole('heading', { name: 'Pending invitations' }).locator('..');
  await expect(pending.getByText(invitee)).toBeVisible();

  const link = await latestEmailLink(invitee, 'invite');
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto(link);
  // Not signed in: sent to sign in, keeping the invitation; signs up from there instead.
  await expect(p2).toHaveURL(/\/login\?next=%2Finvite/);
  await expect(p2.getByText('Sign in (or sign up) with the address the invitation was sent to')).toBeVisible();
  await p2.getByRole('link', { name: 'Sign up' }).click();
  await expect(p2).toHaveURL(/\/register\?next=%2Finvite/);
  await p2.getByPlaceholder('John Doe').fill('Invited Person');
  await p2.getByPlaceholder('name@company.com').fill(invitee);
  await p2.getByPlaceholder('••••••••').fill(PASSWORD);
  await p2.getByRole('button', { name: /create account|sign up|register/i }).click();

  await expect(p2).toHaveURL(/\/invite\?token=/);
  await expect(p2.getByText(/invited .* to join/)).toBeVisible();
  await p2.getByRole('button', { name: /^Join / }).click();
  await expect(p2).toHaveURL(/\/overview$/);
  await other.close();

  await page.reload();
  await expect(page.getByRole('cell', { name: invitee })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pending invitations' })).toHaveCount(0);
});
