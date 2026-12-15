import { expect, test } from '@playwright/test';
import { createProjectAndKeyViaUi, ingest, registerViaUi, selectProject } from './helpers';

// KI-43: every number on screen comes from real data, and empty data looks empty.

test('a project with no data shows empty states, not made-up numbers', async ({ page }) => {
  await registerViaUi(page);

  await page.goto('/overview');
  const status = page.getByRole('region', { name: 'Status breakdown' });
  await expect(status.getByText('No requests in this timeframe.')).toBeVisible();
  await expect(status.getByText('100%')).toHaveCount(0);
  await expect(page.getByText(/Resource Utilization|Cluster Health/i)).toHaveCount(0);
  await expect(page.getByText(/^CPU$|^MEM$/)).toHaveCount(0);

  await page.goto('/live-traffic');
  await expect(page.getByText('Throughput', { exact: true }).first()).toBeVisible();
  // Idle: zero throughput, no made-up latency, and the tail says it is waiting.
  await expect(page.getByRole('region', { name: 'Throughput' })).toContainText('0.00 req/s');
  await expect(page.getByRole('region', { name: 'Avg latency' })).toContainText('—');
  await expect(page.getByText(/Waiting for requests/)).toBeVisible();
  await expect(page.getByText(/Compute Load|Detection Confidence|CORE v2/i)).toHaveCount(0);

  await page.goto('/analytics');
  await expect(page.getByText(/Web analytics/).first()).toBeVisible();
  await expect(page.getByText('GOOD', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/System Health/i)).toHaveCount(0);
  await expect(page.getByText(/Current Visitors|Active now|vs prev period/i)).toHaveCount(0);
  // Engagement is measured: with no page views it is zero, never a sample figure.
  await expect(page.getByText(/^Bounce rate$/).locator('..')).toContainText('0%');
  await expect(page.getByText(/vs previous/)).toHaveCount(0);
  await page.getByRole('tab', { name: 'Speed Insights' }).click();
  await expect(page.getByText(/No Web Vitals samples in the last/)).toBeVisible();
  await expect(page.getByText(/Experience score/)).toHaveCount(0);

  await page.goto('/keys');
  await expect(page.getByRole('heading', { name: 'API keys' })).toBeVisible();
  await expect(page.getByText(/Network Health|KEY_GOVERNANCE/i)).toHaveCount(0);
});

test('with traffic, the overview shows request share per SDK version', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Sdk ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName);
  await selectProject(page, projectName);
  await ingest(page.request, apiKey, [{ endpoint: '/a' }, { endpoint: '/b', statusCode: 500 }]);

  await page.goto('/overview');
  const versions = page.getByRole('region', { name: 'SDK versions' });
  await expect(async () => {
    await page.reload();
    await expect(versions.getByText('1.0.0')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await expect(versions.getByText('2 req · 50% errors')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Status breakdown' }).getByText('No requests in this timeframe.')).toHaveCount(0);

  // KI-44: the distribution uses the server's merged percentiles, so its P99 matches the P99 card.
  const latency = page.getByRole('region', { name: 'Latency distribution' });
  await expect(latency.getByText('P95')).toBeVisible();
  const p99Card = await page
    .getByText(/^\d+(\.\d+)?ms$/)
    .nth(0)
    .textContent();
  await expect(latency.getByText(p99Card!.trim(), { exact: true }).last()).toBeVisible(); // the P99 row
});

// KI-49: headline numbers stay meaningful for a quiet project, and errors count against Apdex.
test('quiet traffic shows a readable rate, Apdex counts 4xx errors, unknown regions are hidden', async ({ page }) => {
  await registerViaUi(page);
  const projectName = `Quiet ${Date.now()}`;
  const apiKey = await createProjectAndKeyViaUi(page, projectName);
  await selectProject(page, projectName);
  await ingest(page.request, apiKey, [
    { endpoint: '/a' },
    { endpoint: '/a' },
    { endpoint: '/a' },
    { endpoint: '/missing', statusCode: 404 },
  ]);

  await page.goto('/overview');
  const requests = page.getByRole('region', { name: 'Requests', exact: true });
  await expect(async () => {
    await page.reload();
    await expect(requests.getByText('4', { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByText(/RPS/)).toHaveCount(0);
  await expect(requests).toContainText(/req\/(hour|min)/);
  await expect(requests).not.toContainText(/^0(\.0+)? /);

  // 3 fast successes and one fast 404: Apdex (3 + 0/2) / 4 = 0.75, not 1.00.
  const apdex = page.getByRole('region', { name: 'Apdex' });
  await expect(apdex).toContainText('0.75');
  await expect(apdex).toContainText('Needs attention');

  // API requests aren't geolocated: no empty region panel, and never one "Unknown" (or raw XX) bar.
  await expect(page.getByRole('region', { name: 'Requests by country' })).toHaveCount(0);
  await expect(page.getByText('XX', { exact: true })).toHaveCount(0);
});
