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

test('live requests stream in with their status, and the live numbers follow the traffic', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Tail ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName);
  await selectProject(page, projectName);

  await page.goto('/live-traffic');
  await expect(page.getByText(/Waiting for requests/)).toBeVisible();

  await ingest(page.request, apiKey, [
    { endpoint: '/api/pay', method: 'POST', statusCode: 502, latencyMs: 3500 },
    { endpoint: '/api/users/1', statusCode: 404 },
    ...Array.from({ length: 8 }, () => ({ endpoint: '/api/ok' })),
  ]);

  // The tail polls every 2 s: the requests appear without a reload, newest first.
  const tail = page.getByRole('list', { name: 'Newest requests' });
  await expect(tail.getByRole('link')).toHaveCount(10, { timeout: 10_000 });
  await expect(tail.getByRole('link', { name: /^502 POST \/api\/pay, 3\.50s/ })).toBeVisible();

  // Errors only: the two failures.
  await page.getByLabel('Errors only').check();
  await expect(tail.getByRole('link')).toHaveCount(2);

  // Once the 5-second bucket completes: 10 requests over the 10-second window, 20 % failed.
  await expect(page.getByRole('region', { name: 'Throughput' })).toContainText('1.00 req/s', { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'Error rate' })).toContainText('20%');
  await expect(page.getByRole('region', { name: 'Busiest endpoints' })).toContainText('/api/ok');

  await tail.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/requests\/[0-9a-f-]{36}/);
});
