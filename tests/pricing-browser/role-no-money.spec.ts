import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { report, type OrderKpiReport } from '../../lib/order-kpi';
import { stockFlowSurfaces } from '../../lib/stockflow-surfaces';
import { billingSheet, orderBootstrap, orderLine, orderSummary, purchaseOrder, purchaseOrderLine, toOrderItem, toOrderResponse } from '../fixtures/api-builders';
import { BILLING_MONEY_KEY, nullMoney, OPERATIONS_MONEY_KEY } from './fixtures/role-no-money';

type Role = 'operations' | 'billing';
const email = 'staff@example.test';
const customerId = '11111111-1111-4111-8111-111111111111';
const itemName = 'Glucose reagent';
const customerName = 'Care Laboratory';
const poNumber = 'PO/26-27/0141';
const ticketNumber = 'SRV-26-0141';
const money = { rate: 365, price: 365, amount: 25550, totalValue: 25550, costPaise: 1200000, grossMarginPercent: 32, gp: 8176 };
const expectedScreens = {
  operations: ['orders', 'stock', 'requests', 'accounts', 'service', 'kpis'],
  billing: ['orders', 'stock', 'requests'],
};
const screens: Record<string, { label: string; marker: string }> = {
  stock: { label: 'stock', marker: itemName },
  orders: { label: 'orders', marker: 'SF-26-0141' },
  requests: { label: 'Purchase', marker: itemName },
  accounts: { label: 'accounts', marker: customerName },
  service: { label: 'service', marker: ticketNumber },
  kpis: { label: 'KPIs', marker: 'Real orders from 16 Dec 2026' },
};

async function mockReads(page: Page, role: Role, screen: string, unmocked: string[], configureKpis?: (data: OrderKpiReport) => void) {
  const key = role === 'operations' ? OPERATIONS_MONEY_KEY : BILLING_MONEY_KEY;
  const now = new Date().toISOString();
  const orders = [141, 142].map((number, index) => ({
    ...orderSummary({
      id: `22222222-2222-4222-8222-${String(number).padStart(12, '0')}`,
      orderNumber: `SF-26-0${number}`, customerName: index ? 'City Laboratory' : customerName,
      status: role === 'billing' ? 'awaiting_tally_billing' : 'awaiting_confirmation', pricingState: 'approved', createdAt: now, updatedAt: now,
      lineCount: 2, totalQuantity: 72, reservedQuantity: 72,
      lines: [
        { ...orderLine({ tallyKey: itemName, itemName, quantity: 70, fulfilledQuantity: 70, baseUnit: 'Nos' }), ...money },
        { ...orderLine({ tallyKey: 'Control reagent', itemName: 'Control reagent', quantity: 2, fulfilledQuantity: 2, baseUnit: 'Nos' }), ...money, amount: 730 },
      ],
    }), ...money, totalValue: 26280,
  }));
  const po = purchaseOrder({ poNumber, totalValue: 25550, lines: [purchaseOrderLine({ itemKey: itemName, itemName, quantity: 70, rate: 365 })] });
  const buyingItems = [itemName, 'Control reagent'].map(name => ({
    ...toOrderItem({ itemKey: name, itemName: name, group: 'Reagents', suggestedQty: 70, waitingOrders: 2,
      lowestSupplier: { supplierName: 'Reagent Supplier' } }), ...money,
  }));
  const operations = { awaitingTallyBilling: role === 'billing' ? 2 : 0, packed: 0, awaitingConfirmation: role === 'operations' ? 2 : 0, readyForPicking: 0, awaitingStock: 0 };
  const bootstrap = orderBootstrap({
    actor: { email, role, roles: [role] }, orders, operations,
    snapshot: { company: 'Suprabha Test', fetchedAt: now, catalog: buyingItems.map(item => ({
      tallyKey: item.itemKey, item: item.itemName, group: 'Reagents', closing: 2, active: true, baseUnit: 'Nos', ...money,
    })) },
    customers: [{ id: customerId, name: customerName, tallyKey: customerName, phone: null, city: 'Pune', tallyBalance: 148000, balanceAsOf: now }],
    pagination: { page: 1, pageCount: 1, pageSize: 20, total: 2 },
  });

  // Register FIRST: later, specific routes override this guard. Only telemetry is best effort.
  await page.route('**/api/**', async route => {
    const request = route.request();
    if (new URL(request.url()).pathname === '/api/usage' && request.method() === 'POST') {
      await route.fulfill({ status: 204 }); // Explicit allow-list: usage telemetry, never screen data.
      return;
    }
    unmocked.push(`${request.method()} ${request.url()}`);
    await route.fulfill({ status: 500, json: { error: 'Unmocked role-no-money request' } });
  });
  async function read(path: string, fixture: unknown) {
    await page.route(`**/api/${path}`, async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      const url = new URL(route.request().url());
      if (url.pathname !== `/api/${path.split(/[?*]/)[0]}`) return route.fallback();
      const body = typeof fixture === 'function' ? (fixture as (url: URL) => unknown)(url) : fixture;
      if (body === undefined) return route.fallback();
      await route.fulfill({ json: nullMoney(body, key) });
    });
  }
  await read('me', { email, roles: [role] });
  await read('push-subscription', { enabled: false, publicKey: '' });
  if (screen === 'kpis') {
    const data = report({ pilotStart: '2026-12-15T18:30:00Z', asOf: '2026-12-17T12:00:00Z', orders: [] });
    data.cohort.orders = 12;
    data.cohort.completeStandardOrders = 12;
    data.orderToFirstDispatch = { sample: 10, medianHours: 5.5, p90Hours: 55.2, overnight: 3, missingEvidence: 2,
      speedBands: [{ band: 'under_4h', orders: 3 }, { band: 'under_24h', orders: 5 }, { band: 'under_48h', orders: 0 }, { band: 'over_48h', orders: 2 }] };
    data.sameDayDispatch = { numerator: 7, denominator: 10, percent: 70 };
    data.perDay = [{ day: '2026-12-16', placed: 7, dispatched: 5 }, { day: '2026-12-17', placed: 5, dispatched: 5 }];
    data.reworkByStep = [{ step: 'packed', orders: 1 }];
    data.orderFill = { lines: { numerator: 19, denominator: 20, percent: 95 }, averageLinePercent: 97.5,
      orders: { numerator: 9, denominator: 10, percent: 90 }, evidenceMissing: 2 };
    data.handoffs = data.handoffs.map(row => ({ ...row, sample: 10, medianHours: 2, p90Hours: 4 }));
    data.openOrderAgeing = [{ status: 'packed', orders: 2, oldestHours: null, missingAge: 2 }];
    data.orderRework = { numerator: 1, denominator: 2, percent: 50, unreviewed: 10 };
    data.stockShortage = { numerator: 1, denominator: 10, percent: 10, packingEvidenceMissing: 2, items: [{ item: 'Test item', orders: 1 }] };
    configureKpis?.(data);
    await read('order-kpi', data);
  }
  await read('orders**', (url: URL) => {
    const params = url.searchParams;
    if (params.has('summary')) return { operations, sourceUpdatedAt: now, ...money };
    if (params.has('detailsFor')) return { exceptions: [], installations: [], ...money };
    if (params.has('eventsFor')) return { events: [], ...money };
    return bootstrap;
  });
  if (role === 'operations') await read('my-actions?*', {
    page: 1, pageSize: 50, total: 1, overdueCount: 1,
    rows: [{ actionId: 'action-141', customerId, customerName, city: 'Pune', actionType: 'visit',
      detail: 'Discuss delivery schedule', dueOn: '2026-12-01', overdue: true, constraintCategory: null, routeToDecider: null, ...money }],
  });
  // Vite does not serve public/stockflow.html. Serve the real shipped UI, never a placeholder.
  await page.route('**/stockflow.html', route => route.fulfill({ contentType: 'text/html', body: readFileSync('public/stockflow.html', 'utf8') }));
  await read('stock**', {
    company: 'Suprabha Test', fetchedAtIso: now, fetchedAt: now, fetchedAtShort: 'Today', operations,
    groups: ['Reagents'], rows: buyingItems.map(item => ({
      group: 'Reagents', item: item.itemName, closing: 2, reorderLevel: 5, minimumOrder: 1,
      shortfall: 3, orderToBePlaced: 70, lastSuppliedParty: customerName, lastSuppliedQty: 70, lastSuppliedDate: now.slice(0, 10), ...money,
    })),
  });
  await read('requirements?*', (url: URL) => {
    const params = url.searchParams;
    if (params.has('alerts')) return { windowDays: 7, alerts: [{
      tallyKey: itemName, itemName, stockBefore: 0, stockAfter: 2, currentStock: 2,
      waitingOrders: 2, waitingQuantity: 70, coveredOrders: 0, sourceAt: now, affectedOrders: 2, ...money,
    }], pagination: { page: 1, pageCount: 1, total: 1 } };
    switch (params.get('view')) {
      case 'to_order': return toOrderResponse({ total: 2, waitingCount: 2, items: buyingItems });
      case 'cover': return { view: 'cover', leadTimeDays: 7, salesThrough: now.slice(0, 10), runsOutCount: 2,
        items: buyingItems.map(item => ({ ...item, state: 'runs_out', daysCover: 2, dailyUse: 1, projectedStock: -5 })) };
      case 'on_po': return { view: 'on_po', items: [{ itemKey: itemName, dueQuantity: 70, poCount: 1, latestPoNumber: poNumber, latestCreatedAt: now, ...money }] };
      case 'idle': return { view: 'idle', page: 1, pageSize: 25, total: 1, idleCount: 1, inStockCount: 2,
        items: [{ itemKey: 'Control reagent', itemName: 'Control reagent', closing: 2, buyerCount: 1, ...money }] };
      case 'reorder_check': return { view: 'reorder_check', coverDays: 30, leadTimeDays: 7, reviewDays: 7, shortCount: 1, levelCount: 1,
        short: [{ itemKey: itemName, closing: 2, onOrder: 70, reorderPoint: 5, orderUpTo: 75, suggestedQty: 3, usedLast90: 90, daysCover: 2, ...money }],
        level: [{ itemKey: itemName, reorderLevel: 5, reorderPoint: 7, orderUpTo: 30, usedLast90: 90, direction: 'low', ...money }] };
      case 'late_pos': return { view: 'late_pos', leadTimeDays: 7, total: 1,
        items: [{ poNumber, supplierName: po.supplierName, createdAt: now, lateDays: 2, dueLines: 1, ...money }] };
      default: return undefined;
    }
  });
  if (screen === 'requests') {
    await read('purchase-orders?*', (url: URL) => url.searchParams.has('tallyReceiptCounts')
      ? { counts: { [po.id]: 1 } }
      : url.searchParams.has('status') ? { page: 1, items: [po], total: 1 } : undefined);
    await read('purchase-orders?unlinked=1&page=1', {
      page: 1, pageSize: 20, total: 1, rows: [{
        sourceId: 'purchase-141', lineKey: '1', date: now.slice(0, 10), reference: 'Purchase 141',
        itemKey: itemName, itemName, quantity: 70, linkedQuantity: 0, unlinkedQuantity: 70, unit: 'Nos',
        openPo: { id: po.id, poNumber, stillDue: 70 }, ...money,
      }],
    });
    await read('product-requests', { requests: [{
      id: 'request-141', product_name: 'Calibration reagent', details: 'Needed next delivery', created_by_email: email, version: 1,
      itemName: 'Calibration reagent', customerName, requestedBy: email, requestedByEmail: email,
      requestedAt: now, createdAt: now, status: 'pending', quantity: 4, notes: 'Needed next delivery', ...money,
    }] });
  }
  // Staff land on Orders (owner, 11 Dec 2026), so Orders reads run before any screen is opened.
  // This read uses POST to batch order IDs; it does not mutate accounts.
  await page.route('**/api/customer-tiers', route => route.request().method() === 'POST'
    ? route.fulfill({ json: nullMoney({ month: '2026-12-01', tiers: Object.fromEntries(orders.map(order => [order.id, 'gold'])) }, key) })
    : route.fallback());
  if (screen === 'orders') {
    await read('users?scope=assignable', { users: [{ email, role }] });
  }
  // Orders stays mounted after navigation; only Billing may request its money sheet.
  // Leave Operations requests unmocked so a permission regression still fails.
  if (role === 'billing') {
    await read('pricing?*', (url: URL) => {
      const order = orders.find(entry => entry.id === url.searchParams.get('orderId'));
      if (!order || url.searchParams.get('view') !== 'billing') return undefined;
      return { ...billingSheet({ orderId: order.id, orderNumber: order.orderNumber, customerName: order.customerName,
        status: order.status, ready: true, quantitySource: 'packed', total: 26280,
        lines: order.lines.map((line, index) => ({ ...money, lineId: `line-${index}`, itemName: line.itemName, unit: 'Nos',
          orderedQuantity: line.quantity, packedQuantity: line.quantity, billQuantity: line.quantity,
          approvedRate: 365, amount: line.quantity * 365 })),
      }), ...money };
    });
  }
  if (screen === 'accounts') await read('accounts?*', {
    accounts: [{ id: customerId, name: customerName, city: 'Pune', appContacts: [],
      owner: { email, territoryId: 'west', territoryName: 'West', since: '2026-10-01', version: 1 },
      location: null, lastVisit: null, nextVisitOn: '2026-12-14', lastOrderOn: '2026-12-01',
      class: { state: 'A', monthlyPaise: '21000000', window: { from: '2026-09-01', to: '2026-11-30' } },
      tallyBalance: 148000, balancePaise: 14800000, walletPaise: 6000000, monthlyWalletPaise: 6000000,
      ourSalesPaise: 2100000, gapPaise: 3900000, ...money }],
    page: { page: 1, pageSize: 50, total: 1 }, owners: [{ email, name: 'Staff' }], territories: [{ id: 'west', name: 'West' }],
    // Real Operations capabilities: monetary payload starts rich, permissions are never elevated.
    canAssign: false, canEraseContacts: false, canSeePowerMap: false, canSeeMyActions: false,
    actorEmail: email, today: '2026-12-14', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' },
  });
  if (screen === 'service') await read('service', {
    assets: [{ installationId: 'installation-141', orderId: orders[0].id, orderNumber: orders[0].orderNumber,
      customerName, customerPhone: null, tallyKey: 'Analyzer', itemName: 'Laboratory analyzer', serialNumber: 'SN-0141',
      installedAt: now, siteContact: 'Lab supervisor', engineerEmail: email, commissioningNotes: 'Commissioned successfully', ...money }],
    tickets: [{ id: 'ticket-141', installationId: 'installation-141', ticketNumber, category: 'calibration', priority: 'normal',
      status: 'open', summary: 'Annual calibration due', createdBy: email, createdAt: now, version: 1, resolution: null, ...money }],
  });
  return orders;
}

function noMoney(text: string, role: Role, area: string) {
  const patterns = role === 'operations' ? [/₹/, /\bcost\b/i, /\bmargin\b/i, /\bGP\b/, /\bprice\b/i, /\bamount\b/i]
    : [/\bcost\b/i, /\bmargin\b/i, /\bGP\b/];
  const leaks = text.split(/\r?\n/).filter(line => patterns.some(pattern => pattern.test(line)));
  expect.soft(leaks, `${role} ${area}: forbidden money text:\n${leaks.join('\n')}`).toEqual([]);
}

async function expandDetails(page: Page, root: Locator) {
  const closed = root.locator('details:not([open]) > summary').filter({ visible: true });
  for (let count = 0; count < 40 && await closed.count(); count++) {
    await closed.first().click();
    // Opening a section may fetch data and add more nested details.
    await page.waitForLoadState('networkidle');
  }
  await expect(closed, 'All reachable collapsed sections must be expanded (cap: 40)').toHaveCount(0);
  await page.waitForLoadState('networkidle');
}

test.describe('Operations never sees money; Billing never sees cost, margin or GP', () => {
  // pricing-desktop / pricing-mobile already supply both projects; do not double the matrix.
  for (const role of ['operations', 'billing'] as const) {
    for (const screen of stockFlowSurfaces([role])) {
      test(`${role} ${screen}: no money`, async ({ page }, info) => {
        expect(stockFlowSurfaces([role]), 'New role surfaces require explicit money coverage').toEqual(expectedScreens[role]);
        const target = screens[screen];
        expect(target, `Missing coverage for ${screen}`).toBeDefined();
        if (info.project.name.includes('mobile')) await page.setViewportSize({ width: 375, height: 812 });
        else if (screen === 'kpis') await page.setViewportSize({ width: 1280, height: 900 });
        const unmocked: string[] = [];
        const orders = await mockReads(page, role, screen, unmocked, data => {
          data.sameDayDispatch = { numerator: 6, denominator: 10, percent: 60 };
        });
        try {
          await page.goto(`/?view=frame&role=${role}&roles=${role}`);
          const stock = page.frameLocator('iframe[title="Suprabha stock dashboard"]');
          await page.waitForLoadState('networkidle');
          // Check the landing Orders screen too, before navigation can hide its billing sheet.
          noMoney(await page.locator('main').first().innerText(), role, `${screen} landing Orders`);
          let navigation = page.getByRole('button', { name: new RegExp(`^${target.label}$`, 'i') }).filter({ visible: true });
          if (!await navigation.count()) {
            await page.getByRole('button', { name: 'More', exact: true }).click();
            navigation = page.getByRole('button', { name: new RegExp(`^${target.label}$`, 'i') }).filter({ visible: true });
          }
          await navigation.click();
          // Staff land on Orders, so the Stock iframe mounts only when Stock is opened.
          if (screen === 'stock') await expect(stock.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
          const main = page.locator('main').first();
          if (screen === 'stock') {
            // Stock groups start collapsed. Open the fixture's group to prove actual item rendering.
            await stock.locator('details[data-group="Reagents"] > summary').click();
            await expect(stock.getByRole('button', { name: target.marker, exact: true })).toBeVisible();
            await expandDetails(page, stock.locator('main'));
            noMoney(await stock.locator('body').innerText(), role, 'Stock iframe (including its header)');
          } else {
            await expect(main.getByText(target.marker, { exact: false }).filter({ visible: true }).first()).toBeVisible();
          }
          await expandDetails(page, main);
          if (screen === 'kpis') {
            const dispatch = main.getByRole('region', { name: 'Order to first dispatch', exact: true });
            for (const text of ['typical order (median)', 'orders leave within this time', 'Under 4 hours: 3', 'Target 70% or more', '10 orders · 2 missing evidence']) await expect(dispatch).toContainText(text);
            await expect(dispatch.locator('[data-target-status="missed"]')).toHaveText('Below target');
            expect(await dispatch.evaluate(card => card.scrollWidth - card.clientWidth)).toBeLessThanOrEqual(0);
            await expect(main).toContainText('Target 95% or more');
            for (const label of ['On target', 'Below target', 'Too early to judge']) await expect(main.getByText(label, { exact: true })).toHaveCount(1);
            await expect(main.getByRole('region', { name: 'Tally check', exact: true }).locator('[data-target-status]')).toHaveCount(0);
            for (const text of ['Order fill rate', 'Lines packed in full: 19 of 20', 'Dispatched the same day: 6 of 10 (60%)', 'Orders per day', 'Today: 5 placed, 5 dispatched', 'Corrections by step']) await expect(main).toContainText(text);
          }
          noMoney(await main.innerText(), role, `${screen} main`);
          if (screen === 'requests' && role === 'operations') await expect(main.getByText(poNumber, { exact: true })).toBeVisible();
          if (screen === 'orders') {
            // A populated list alone misses the order workspace, especially on phones.
            for (const order of orders) {
              await page.getByRole('button', { name: new RegExp(`^${order.orderNumber}`) }).filter({ visible: true }).first().click();
              const dialog = page.getByRole('dialog', { name: `Order ${order.orderNumber}`, exact: true });
              const detail = await dialog.isVisible() ? dialog : page.getByLabel('Selected order workspace');
              await expect(detail.getByText(order.customerName, { exact: true }).filter({ visible: true }).first()).toBeVisible();
              if (role === 'billing') await expect(detail.getByRole('region', { name: 'Billing sheet' })).toContainText('₹365');
              await expandDetails(page, detail);
              await expect(detail.getByText(itemName, { exact: true }).filter({ visible: true }).first()).toBeVisible();
              noMoney(await detail.innerText(), role, `${screen} ${order.orderNumber} detail`);
              if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Back to orders', exact: true }).click();
            }
          }
          const bell = page.getByRole('button', { name: /^Notifications/ });
          await expect(bell).toBeVisible();
          await bell.click();
          const notifications = page.getByRole('dialog', { name: 'Notifications', exact: true });
          await expect(notifications).toContainText('SF-26-0141', { timeout: 20000 });
          await page.waitForLoadState('networkidle');
          noMoney(await notifications.innerText(), role, 'notification panel');
          for (const header of await page.locator('header').all()) noMoney(await header.innerText(), role, 'header');
          noMoney(await main.innerText(), role, `${screen} final frame`);
        } finally {
          expect(unmocked, 'Every screen-data request must have an explicit fixture').toEqual([]);
        }
      });
    }
  }
});
