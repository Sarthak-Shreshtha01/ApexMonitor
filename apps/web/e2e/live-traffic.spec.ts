import { expect, test } from '@playwright/test';
import { createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

test('live traffic joins the project room and receives pulses for new requests', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Live ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName);
  await selectProject(page, projectName);

  const frames: string[] = [];
  page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));

  await page.goto('/live-traffic');
  // "Live" appears only after the server accepted the join (token + membership).
  await expect(page.getByRole('status').filter({ hasText: /^Live$/ })).toBeVisible();
  expect(frames.some((f) => f.includes('join:error'))).toBe(false);

  await ingest(
    page.request,
    apiKey,
    Array.from({ length: 10 }, () => ({ endpoint: '/api/live-check' })),
  );
  await expect.poll(() => frames.some((f) => f.includes('pulse:live') && f.includes('/api/live-check')), { timeout: 15_000 }).toBe(true);
});

test('error rate and recent errors cover the whole timeframe, not the last minute or newest requests', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Errors ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName);
  await selectProject(page, projectName);

  // Three errors, then more successful requests than the old client-side filter looked at.
  await ingest(page.request, apiKey, [
    { endpoint: '/api/pay', method: 'POST', statusCode: 500 },
    { endpoint: '/api/pay', method: 'POST', statusCode: 502 },
    { endpoint: '/api/users/1', statusCode: 404 },
  ]);
  await ingest(
    page.request,
    apiKey,
    Array.from({ length: 57 }, () => ({ endpoint: '/api/ok' })),
  );

  await page.goto('/live-traffic');
  // 3 of 60 requests failed: 5%, whatever the last minute looked like (it used to read 0.00%).
  await expect.poll(async () => (await page.getByText('3 errors').count()) > 0, { timeout: 20_000 }).toBe(true);
  await expect(page.getByText('5%', { exact: true })).toBeVisible();

  const stream = page.getByRole('region', { name: 'Recent errors' });
  await expect(stream.getByRole('link')).toHaveCount(3);
  await stream.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/requests\/[0-9a-f-]{36}/);
});
