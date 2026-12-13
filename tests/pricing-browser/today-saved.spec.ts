import { expect, test, type Page } from '@playwright/test';
import { orderBootstrap } from '../fixtures/api-builders';
import type { Today } from '../../lib/today';

// Owner gate, 10 Dec 2026: Today opens within 1 second from a saved copy, then fresh data.
const email = 'staff@example.test';
const storageKey = `stockflow-today-v1:${encodeURIComponent(email)}`;
const now = '2026-10-30T09:00:00Z';
const orderId = '11111111-1111-4111-8111-111111111111';
const today: Today = {
  policyVersion: 'today-v1', generatedAt: now, coverageCertified: true,
  unblock: { total: 1, rows: [{ type: 'approve_price', title: 'Apollo Clinic Lab', subtitle: '2 lines awaiting price approval', valuePaise: 4_800_000, approximate: true, since: now, rankReason: 'value_known', target: { kind: 'order', orderId } }] },
  grow: { total: 0, rows: [] },
};

async function mockApi(page: Page, opts: { delayMs: () => number; failToday: () => boolean }) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const wait = opts.delayMs();
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    if (url.pathname === '/api/today') return opts.failToday() ? route.fulfill({ status: 503, json: { error: 'Unavailable' } }) : route.fulfill({ json: today });
    if (url.pathname === '/api/me') return route.fulfill({ json: { email, roles: ['administrator'] } });
    if (url.pathname === '/api/push-subscription') return route.fulfill({ json: { enabled: false, publicKey: '' } });
    if (url.pathname === '/api/usage') return route.fulfill({ status: 204 });
    if (url.pathname === '/api/wallet') return route.fulfill({ json: { coverage: { certified: true } } });
    if (url.pathname === '/api/my-actions') return route.fulfill({ json: { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } });
    if (url.pathname === '/api/orders') return route.fulfill({ json: orderBootstrap({ actor: { email, role: 'administrator', roles: ['administrator'] }, snapshot: { company: 'T', fetchedAt: now, catalog: [] }, customers: [], operations: {}, orders: [], pagination: { total: 0, page: 1, pageCount: 1, pageSize: 20 } }) });
    return route.fulfill({ json: {} });
  });
}

const frameUrl = '/?view=frame&role=administrator&roles=administrator';

test('Today shows the saved copy at once, then fresh data', async ({ page }) => {
  let delay = 0;
  await mockApi(page, { delayMs: () => delay, failToday: () => false });
  await page.goto(frameUrl);
  await expect(page.getByText('Apollo Clinic Lab').first()).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).not.toBeNull();

  delay = 3000;
  await page.reload();
  const started = Date.now();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible({ timeout: 1000 });
  await expect(page.getByText('Apollo Clinic Lab').first()).toBeVisible({ timeout: 1000 });
  await expect(page.getByText(/Saved · updated/)).toBeVisible({ timeout: 1000 });
  expect(Date.now() - started).toBeLessThan(1500);
  await expect(page.getByText(/Saved · updated/)).toBeHidden({ timeout: 10_000 });
  await expect(page.getByText('Apollo Clinic Lab').first()).toBeVisible();
});

test('a failed refresh keeps the saved rows and says it could not refresh', async ({ page }) => {
  let fail = false;
  await mockApi(page, { delayMs: () => 0, failToday: () => fail });
  await page.goto(frameUrl);
  await expect(page.getByText('Apollo Clinic Lab').first()).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).not.toBeNull();

  fail = true;
  await page.reload();
  await expect(page.getByText(/Saved · updated/)).toContainText('could not refresh');
  await expect(page.getByText('Apollo Clinic Lab').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(page.getByText('Today could not load')).toHaveCount(0);
});

test('sign-out removes the saved Today', async ({ page }) => {
  await mockApi(page, { delayMs: () => 0, failToday: () => false });
  await page.route('**/signout-with-chatgpt**', route => route.fulfill({ contentType: 'text/html', body: '<p>signed out</p>' }));
  await page.goto(frameUrl);
  await expect(page.getByText('Apollo Clinic Lab').first()).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).not.toBeNull();
  await page.getByRole('link', { name: 'Sign out staff@example.test', exact: true }).click();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
});
