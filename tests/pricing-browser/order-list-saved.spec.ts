import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { orderBootstrap, orderLine, orderSummary } from '../fixtures/api-builders';
import { nullMoney, OPERATIONS_MONEY_KEY } from './fixtures/role-no-money';

// Owner gate, 10 Dec 2026: the first open of Orders shows a list within 1 second, then fresh data.
const email = 'staff@example.test';
const storageKey = `stockflow-order-list-v1:${encodeURIComponent(email)}`;
const money = { rate: 365, price: 365, amount: 25550, totalValue: 25550, costPaise: 1200000, grossMarginPercent: 32, gp: 8176 };

function mockData() {
  const now = new Date().toISOString();
  const orders = [141, 142].map(number => ({
    ...orderSummary({
      id: `22222222-2222-4222-8222-${String(number).padStart(12, '0')}`,
      orderNumber: `SF-26-0${number}`, customerName: number === 141 ? 'Care Laboratory' : 'City Laboratory',
      status: 'awaiting_confirmation', pricingState: 'approved', createdAt: now, updatedAt: now,
      lineCount: 1, totalQuantity: 70, reservedQuantity: 70,
      lines: [{ ...orderLine({ tallyKey: 'Glucose reagent', itemName: 'Glucose reagent', quantity: 70, baseUnit: 'Nos' }), ...money }],
    }), ...money, totalValue: 25550,
  }));
  return nullMoney(orderBootstrap({
    actor: { email, role: 'operations', roles: ['operations'] }, orders,
    operations: { awaitingConfirmation: 2, awaitingTallyBilling: 0, packed: 0, readyForPicking: 0, awaitingStock: 0 },
    snapshot: { company: 'Suprabha Test', fetchedAt: now, catalog: [] },
    customers: [],
    pagination: { page: 1, pageCount: 1, pageSize: 20, total: 2 },
  }), OPERATIONS_MONEY_KEY);
}

async function mockApi(page: Page, delayMs: () => number) {
  const bootstrap = mockData();
  await page.route('**/stockflow.html', route => route.fulfill({ contentType: 'text/html', body: readFileSync('public/stockflow.html', 'utf8') }));
  await page.route('**/signout-with-chatgpt**', route => route.fulfill({ contentType: 'text/html', body: '<p>signed out</p>' }));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const wait = delayMs();
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    if (url.pathname === '/api/orders' && route.request().method() === 'GET') {
      const params = url.searchParams;
      if (params.has('summary')) return route.fulfill({ json: { operations: bootstrap.operations, sourceUpdatedAt: new Date().toISOString() } });
      if (params.has('detailsFor')) return route.fulfill({ json: { exceptions: [], installations: [] } });
      if (params.has('eventsFor')) return route.fulfill({ json: { events: [] } });
      return route.fulfill({ json: bootstrap });
    }
    if (url.pathname === '/api/me') return route.fulfill({ json: { email, roles: ['operations'] } });
    if (url.pathname === '/api/push-subscription') return route.fulfill({ json: { enabled: false, publicKey: '' } });
    if (url.pathname === '/api/usage') return route.fulfill({ status: 204 });
    return route.fulfill({ json: {} });
  });
}

async function openOrders(page: Page) {
  const nav = page.locator('nav').filter({ has: page.getByRole('button', { name: /^orders$/i }) }).filter({ visible: true }).first();
  await nav.getByRole('button', { name: /^orders$/i }).click();
}

test('first open of Orders shows the saved list at once, then fresh data', async ({ page }) => {
  let delay = 0;
  await mockApi(page, () => delay);
  await page.goto('/?view=frame&role=operations');
  await openOrders(page);
  await expect(page.getByText('SF-26-0141').first()).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).not.toBeNull();

  delay = 3000;
  await page.reload();
  const started = Date.now();
  await openOrders(page);
  await expect(page.getByText('SF-26-0141').first()).toBeVisible({ timeout: 1000 });
  await expect(page.getByText(/Saved list · updated/)).toBeVisible({ timeout: 1000 });
  expect(Date.now() - started).toBeLessThan(1500);
  await expect(page.getByText(/Saved list · updated/)).toBeHidden({ timeout: 10_000 });
  await expect(page.getByText('SF-26-0141').first()).toBeVisible();
});

test('the saved list on the device holds no money values', async ({ page }) => {
  await mockApi(page, () => 0);
  await page.goto('/?view=frame&role=operations');
  await openOrders(page);
  await expect(page.getByText('SF-26-0141').first()).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).not.toBeNull();
  const raw = await page.evaluate(key => localStorage.getItem(key), storageKey);
  const keys: string[] = [];
  const moneyValues: string[] = [];
  (function walk(value: unknown) {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') for (const [name, entry] of Object.entries(value)) {
      keys.push(name);
      // The server sends money fields to Operations as null; a saved copy must never hold a value.
      if (OPERATIONS_MONEY_KEY.test(name) && entry !== null) moneyValues.push(`${name}=${JSON.stringify(entry)}`);
      walk(entry);
    }
  })(JSON.parse(raw!));
  expect(keys.length).toBeGreaterThan(0);
  expect(moneyValues).toEqual([]);
  for (const name of ['catalog', 'customers', 'tallyInvoices']) expect(keys).not.toContain(name);
});

test('sign-out removes the saved order list', async ({ page }) => {
  await mockApi(page, () => 0);
  await page.goto('/?view=frame&role=operations');
  await openOrders(page);
  await expect(page.getByText('SF-26-0141').first()).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).not.toBeNull();
  await page.getByRole('link', { name: 'Sign out staff@example.test', exact: true }).click();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
});
