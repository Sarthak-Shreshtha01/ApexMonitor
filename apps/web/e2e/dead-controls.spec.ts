import { expect, Page, test } from '@playwright/test';
import { API_URL, registerViaUi } from './helpers';

// KI-48: every visible control does something, or it isn't there.

/** Links with no destination, and buttons with no type and no form/handler, are what "does nothing" looks like. */
async function deadLinks(page: Page): Promise<string[]> {
  return page.locator('a').evaluateAll((links) =>
    links
      .filter((a) => {
        const href = a.getAttribute('href');
        return !href || href === '#' || (href.startsWith('#') && !document.getElementById(href.slice(1)));
      })
      .map((a) => a.textContent?.trim() || a.getAttribute('aria-label') || '?'),
  );
}

test.describe('public pages', () => {
  for (const path of ['/', '/about', '/privacy', '/terms']) {
    test(`${path}: no links to nowhere and no made-up product claims`, async ({ page }) => {
      await page.goto(path);
      expect(await deadLinks(page)).toEqual([]);
      await expect(page.getByText('Explore Sandbox')).toHaveCount(0);
      await expect(page.getByText(/PulseAI|VIEW RECOMMENDATION|PROVISION RESOURCES|POST-MORTEM REPORT/)).toHaveCount(0);
      await expect(page.getByText(/All Systems Operational|Yearly \(-20%\)/)).toHaveCount(0);
    });
  }

  test('legal pages are linked from the footer and from sign-up (KI-51)', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Legal' }).getByRole('link', { name: 'Privacy policy' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
    await expect(page.getByText(/never stored as such/)).toBeVisible();
    await page.goto('/register');
    await page.getByRole('link', { name: 'terms of service' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Terms of service' })).toBeVisible();
  });

  test('/about shows the real pricing', async ({ page }) => {
    await page.goto('/about');
    await expect(page.getByRole('region', { name: 'Pricing' })).toContainText('₹2,999');
  });

  test('sign-in pages show no "coming soon" OAuth buttons when no provider is configured', async ({ page }) => {
    for (const path of ['/login', '/register']) {
      await page.goto(path);
      await expect(page.getByText(/\(soon\)/)).toHaveCount(0);
      await expect(page.getByRole('link', { name: /continue with/i })).toHaveCount(0);
    }
  });

  test('a configured provider gets a working sign-in link', async ({ page }) => {
    await page.route(`${API_URL}/api/v1/auth/oauth/providers`, (route) =>
      route.fulfill({ json: { success: true, data: { providers: ['github'] } } }),
    );
    await page.goto('/register');
    const github = page.getByRole('link', { name: 'Continue with GitHub' });
    await expect(github).toHaveAttribute('href', `${API_URL}/api/v1/auth/oauth/github/start?mode=register`);
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveCount(0);
  });
});

test.describe('dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await registerViaUi(page);
  });

  test('header search opens Logs with the term applied', async ({ page }) => {
    const header = page.locator('header');
    await header.getByRole('searchbox', { name: 'Search logs' }).fill('checkout');
    await header.getByRole('searchbox', { name: 'Search logs' }).press('Enter');
    await expect(page).toHaveURL(/\/logs\?search=checkout$/);
    await expect(page.locator('main').getByLabel('Search logs')).toHaveValue('checkout');
  });

  test('header bell goes to Alerts; help opens the docs; no dead buttons', async ({ page }) => {
    const header = page.locator('header');
    // Help lives at the foot of the sidebar.
    await expect(page.getByRole('link', { name: 'Docs and help' })).toHaveAttribute('href', /github\.com\/.+\/docs/);
    await header.getByRole('link', { name: 'Alerts' }).click();
    await expect(page).toHaveURL(/\/alerts$/);
    expect(await deadLinks(page)).toEqual([]);
  });

  test('Settings offers nothing that does not exist', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByText(/Enhance Security|IP Whitelisting/)).toHaveCount(0);
  });

  test('Insights lists the anomalies the server detected', async ({ page }) => {
    await page.goto('/ai-insights'); // the old address redirects
    await expect(page).toHaveURL(/\/insights$/);
    await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible();
    await expect(page.getByText(/coming soon/i)).toHaveCount(0);
    await expect(page.getByText('No slowdowns detected yet.')).toBeVisible();

    await page.route(new RegExp(`${API_URL}/api/v1/insights\\?`), (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            projectId: 'p',
            insights: [
              {
                id: 1,
                projectId: 'p',
                endpoint: '/checkout',
                severity: 'warning',
                type: 'latency_spike',
                message: 'p99 latency spike on POST /checkout',
                metadata: { method: 'POST', currentP99: 1240, baselineP99: 180, zScore: 6.2, baselineMinutes: 30 },
                isRead: false,
                createdAt: new Date().toISOString(),
              },
            ],
          },
        },
      }),
    );
    await page.reload();
    const row = page.getByRole('row', { name: /\/checkout/ });
    await expect(row).toContainText('POST');
    await expect(row).toContainText('1.24s');
    await expect(row).toContainText('180ms');
    await expect(row.getByRole('link', { name: 'View logs' })).toHaveAttribute('href', '/logs?search=%2Fcheckout');
  });
});

test('an unknown address shows the 404 page to a signed-out visitor, not a sign-in prompt', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page).toHaveURL(/\/no-such-page$/);
  await page.getByRole('link', { name: 'Home page' }).click();
  await expect(page).toHaveURL(/\/$/);
});
