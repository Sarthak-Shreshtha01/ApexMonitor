import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';
import { registerViaUi } from './helpers';

// KI-50: every page passes automated WCAG 2.1 A/AA checks.

async function violations(page: Page, include?: string) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  // A modal dims the page behind it; scan the dialog itself, not the dimmed page.
  if (include) builder = builder.include(include);
  const results = await builder.analyze();
  return results.violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    nodes: v.nodes.slice(0, 5).map((n) => `${n.target.join(' ')} :: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`),
    count: v.nodes.length,
  }));
}

for (const path of [
  '/',
  '/about',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/privacy',
  '/terms',
  '/refunds',
]) {
  test(`public page ${path} has no WCAG violations`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('load');
    expect(await violations(page)).toEqual([]);
  });
}

test('dashboard pages have no WCAG violations', async ({ page }) => {
  test.setTimeout(120_000);
  await registerViaUi(page);
  const found: Record<string, unknown> = {};
  for (const path of [
    '/overview',
    '/analytics',
    '/live-traffic',
    '/endpoints',
    '/errors',
    '/activity',
    '/slos',
    '/analysis',
    '/logs',
    '/keys',
    '/alerts',
    '/insights',
    '/billing',
    '/settings',
  ]) {
    await page.goto(path);
    await page.waitForLoadState('load');
    await page.waitForTimeout(500); // let client data settle into its final state
    const v = await violations(page);
    if (v.length) found[path] = v;
  }
  expect(found).toEqual({});
});

test('dialogs and forms opened from the dashboard have no WCAG violations', async ({ page }) => {
  await registerViaUi(page);
  const found: Record<string, unknown> = {};
  const check = async (name: string) => {
    await expect(page.getByRole('dialog')).toBeVisible();
    const v = await violations(page, '[role="dialog"]');
    if (v.length) found[name] = v;
  };

  await page.goto('/keys');
  await page.getByRole('button', { name: 'New key' }).first().click();
  await check('keys: generate key dialog');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await check('settings: edit profile');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Invite member' }).click();
  await check('settings: invite member');

  expect(found).toEqual({});
});

test('timeframe: buttons expose their state, and phones can change it', async ({ page }) => {
  await registerViaUi(page);
  const group = page.getByRole('group', { name: 'Timeframe' });
  await group.getByRole('button', { name: '7d' }).click();
  await expect(group.getByRole('button', { name: '7d' })).toHaveAttribute('aria-pressed', 'true');
  await expect(group.getByRole('button', { name: '1h' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');

  await page.setViewportSize({ width: 390, height: 844 });
  const select = page.getByRole('combobox', { name: 'Timeframe' });
  await expect(select).toBeVisible();
  await select.selectOption('6h');
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole('group', { name: 'Timeframe' }).getByRole('button', { name: '6h' })).toHaveAttribute('aria-pressed', 'true');
  expect(await violations(page)).toEqual([]);
});
