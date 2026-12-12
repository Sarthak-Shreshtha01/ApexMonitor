import { expect, test } from '@playwright/test';
import { API_URL, PASSWORD, confirmEmailViaLink, loginViaUi, selectProject, uniqueEmail } from './helpers';

// KI-52: a developer is never offered an action the API refuses (keys and alerts are owner-only).
test('a developer sees keys and alerts read-only; the owner can manage them', async ({ page, request }) => {
  const register = async (prefix: string, name: string) => {
    const email = uniqueEmail(prefix);
    const res = await request.post(`${API_URL}/api/v1/auth/register`, { data: { email, password: PASSWORD, name } });
    expect(res.status()).toBe(201);
    return { email, token: (await res.json()).data.accessToken as string };
  };
  const owner = await register('owner', 'Owner Person');
  const dev = await register('dev', 'Dev Person');
  const auth = { authorization: `Bearer ${owner.token}` };
  const projectId = (await (await request.get(`${API_URL}/api/v1/projects`, { headers: auth })).json()).data.projects[0].id;
  expect((await request.post(`${API_URL}/api/v1/keys`, { headers: auth, data: { projectId, label: 'Backend' } })).status()).toBe(201);
  expect(
    (
      await request.post(`${API_URL}/api/v1/alerts/rules`, {
        headers: auth,
        data: { projectId, name: 'Slow API', conditionType: 'latency_p99_high', threshold: 1000, windowMinutes: 5 },
      })
    ).status(),
  ).toBe(201);
  await confirmEmailViaLink(page, owner.email); // adding members needs a confirmed account
  const added = await request.post(`${API_URL}/api/v1/projects/${projectId}/members`, {
    headers: auth,
    data: { email: dev.email, role: 'developer' },
  });
  expect(added.status()).toBe(201);

  await page.goto('/login');
  await loginViaUi(page, dev.email);
  await expect(page).toHaveURL(/overview/);
  // The developer owns their own project too; check the one they were added to.
  await selectProject(page, "Owner's Project");
  await page.goto('/keys');
  const shared = page.getByRole('heading', { name: "Owner's Project" }).locator('xpath=ancestor::section[1]');
  await expect(shared.getByText('Backend', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(shared.getByRole('button', { name: 'Generate New Key' })).toHaveCount(0);
  await expect(shared.getByRole('button', { name: /^Revoke key/ })).toHaveCount(0);
  await expect(shared.getByText('Only project owners can create or revoke keys.')).toBeVisible();
  await expect(page.getByRole('button', { name: /generate browser key/i })).toHaveCount(0);

  await page.goto('/alerts');
  await expect(page.getByText('Slow API')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete Slow API' })).toHaveCount(0);
  await expect(page.getByText('Only project owners can create, pause or delete alert rules.')).toBeVisible();

  // The owner still has every control, and revoking asks first.
  await page.context().clearCookies();
  await page.goto('/login');
  await loginViaUi(page, owner.email);
  await expect(page).toHaveURL(/overview/);
  await page.goto('/keys');
  await expect(page.getByRole('button', { name: 'Generate New Key' }).first()).toBeVisible();
  let asked = '';
  page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Revoke key Backend' }).filter({ visible: true }).first().click();
  expect(asked).toContain("can't be undone");
  await expect(page.getByText('Backend', { exact: true }).filter({ visible: true }).first()).toBeVisible(); // dismissed: still there
  await page.goto('/alerts');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});
