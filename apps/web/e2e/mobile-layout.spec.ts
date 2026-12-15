import { expect, test } from '@playwright/test';
import { registerViaUi } from './helpers';

// Every page fits a 390 px phone screen: nothing makes the whole page scroll sideways
// (wide tables scroll inside their own container).
test.use({ viewport: { width: 390, height: 844 } });

const pageWidth = (page: import('@playwright/test').Page) =>
  page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));

for (const path of ['/', '/login', '/register', '/privacy', '/terms', '/refunds', '/status']) {
  test(`public page ${path} fits a phone screen`, async ({ page }) => {
    await page.goto(path);
    const { scroll, view } = await pageWidth(page);
    expect(scroll).toBeLessThanOrEqual(view);
  });
}

test('dashboard pages fit a phone screen', async ({ page }) => {
  test.setTimeout(120_000);
  await registerViaUi(page);
  const overflowing: Record<string, number> = {};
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
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const { scroll, view } = await pageWidth(page);
    if (scroll > view) overflowing[path] = scroll;
  }
  expect(overflowing).toEqual({});
});
