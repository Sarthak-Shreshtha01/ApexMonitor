import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { ingestSnippet } from '../features/overview/onboarding-snippets';
import { API_URL, registerViaUi } from './helpers';

// P4d: a new project's Overview walks the user from nothing to their first request.
test('new project: create a key, send the snippet request, watch Overview pick it up', async ({ page }) => {
  await registerViaUi(page);

  const setup = page.getByRole('region', { name: 'Send your first request' });
  await expect(setup).toBeVisible();
  await expect(setup.getByRole('status')).toHaveText(/Waiting for the first request/);

  await setup.getByRole('button', { name: 'Create an ingest key' }).click();
  const key =
    (
      await setup
        .locator('code', { hasText: /^[a-z]+_/ })
        .first()
        .textContent()
    )?.trim() ?? '';
  expect(key.length).toBeGreaterThan(20);

  // Every snippet is filled in with the real API URL and the new key.
  const snippet = setup.locator('pre');
  await expect(snippet).toContainText(`${API_URL}/api/v1/ingest`);
  await expect(snippet).toContainText(key);
  for (const tab of ['Node (Express)', 'Python']) {
    await setup.getByRole('button', { name: tab }).click();
    await expect(snippet).toContainText(key);
    await expect(snippet).toContainText(API_URL);
  }
  await setup.getByRole('button', { name: 'Node (Express)' }).click();
  await expect(snippet).toContainText("import { ApexClient } from '@apexmonitor/sdk'");

  // Run the curl snippet exactly as shown.
  await setup.getByRole('button', { name: 'curl' }).click();
  const shown = (await snippet.textContent()) ?? '';
  expect(shown).toBe(ingestSnippet('curl', API_URL, key));
  const status = execFileSync('bash', ['-c', `${shown} -s -o /dev/null -w "%{http_code}"`]).toString();
  expect(status).toBe('202');

  // No reload: the page notices the first request by itself.
  await expect(setup).toHaveCount(0, { timeout: 45_000 });
  await expect(page.getByRole('region', { name: 'Requests', exact: true })).toContainText('1');
});
