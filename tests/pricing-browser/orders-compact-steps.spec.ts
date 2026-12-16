import { expect, test, type Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { orderBootstrap, orderLine, orderSummary } from '../fixtures/api-builders';

async function inside(pane: Locator, target: Locator) {
  await expect(target).toBeVisible();
  const outer = await pane.boundingBox();
  const viewport = pane.page().viewportSize()!;
  const inner = await target.boundingBox();
  expect(outer).not.toBeNull();
  expect(inner).not.toBeNull();
  expect(inner!.y).toBeGreaterThanOrEqual(Math.max(0, outer!.y));
  expect(inner!.y + inner!.height).toBeLessThanOrEqual(Math.min(viewport.height, outer!.y + outer!.height) + 1);
  expect(inner!.x).toBeGreaterThanOrEqual(Math.max(0, outer!.x));
  expect(inner!.x + inner!.width).toBeLessThanOrEqual(Math.min(viewport.width, outer!.x + outer!.width) + 1);
}

for (const step of [
  { name: 'Pack', status: 'confirmed', action: 'Packed · all items' },
  { name: 'Bill', status: 'awaiting_tally_billing', action: 'Mark billed' },
  { name: 'Dispatch', status: 'ready_for_dispatch', action: 'Dispatch · Local delivery' },
]) {
  for (const viewport of [
    { width: 1280, height: 560 },
    { width: 1366, height: 650 },
    { width: 1280, height: 500 },
    { width: 1024, height: 600 },
    { width: 1440, height: 700 },
    { width: 1024, height: 464 },
    { width: 1280, height: 900 },
    { width: 1920, height: 1080 },
    { width: 1023, height: 600 },
  ]) {
  test(`${step.name} layout at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'pricing-desktop', 'Desktop control centre only');
    // Request fixtures have no realtime failure hook; exercise the fallback without the error banner.
    await page.setViewportSize(viewport);
    const order = orderSummary({ id: 'compact-order', orderNumber: 'SF-COMPACT-001', customerName: 'Compact Laboratory',
      status: step.status, pricingState: 'approved', source: 'phone', notes: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      lines: [orderLine({ tallyKey: 'GLUCOSE', itemName: 'Glucose', quantity: 1, fulfilledQuantity: 1, baseUnit: 'Nos' })],
      lineCount: 1, totalQuantity: 1, tallyInvoiceNumber: null });
    await page.route('**/api/staff-auth', route => route.fulfill({ json: { ok: true, renewAfterSeconds: 3000 } }));
    await page.route('**/api/me', route => route.fulfill({ json: { roles: ['administrator'] } }));
    await page.route('**/api/stock**', route => route.fulfill({ json: { rows: [], groups: [] } }));
    await page.route('**/api/requirements?view=to_order&page=1', route => route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 25 } }));
    await page.route('**/stockflow.html', route => route.fulfill({ contentType: 'text/html', body: readFileSync('public/stockflow.html', 'utf8') }));
    await page.route('**/api/orders**', route => route.fulfill({ json: orderBootstrap({
      actor: { email: 'staff@example.test', role: 'administrator', roles: ['administrator'] },
      snapshot: { company: 'TEST', fetchedAt: new Date().toISOString(), catalog: [] }, customers: [], orders: [order],
      pagination: { total: 1, page: 1, pageCount: 1, pageSize: 20 },
    }) }));
    await page.route('**/api/pricing**', route => route.fulfill({ json: {
      ready: true, orderId: order.id, orderNumber: order.orderNumber, customerName: order.customerName,
      quantitySource: 'packed', total: 100,
      lines: [{ lineId: 'line-1', itemName: 'Glucose', billQuantity: 1, approvedRate: 100, amount: 100, unit: 'Nos' }],
    } }));
    await page.goto('/?view=staff-frame');
    await page.getByRole('navigation', { name: 'Application sections' }).getByRole('button', { name: /^orders$/i }).click();
    const pane = page.getByLabel('Selected order workspace');
    if (viewport.width < 1024) {
      await expect(page.getByText('SF-COMPACT-001', { exact: false }).first()).toBeVisible();
      await expect(pane).toHaveCount(0);
      await expect(page.getByRole('complementary', { name: 'Desktop order queue' })).toHaveCount(0);
      return;
    }
    await expect(pane).toBeVisible();
    await page.getByRole('complementary', { name: 'Desktop order queue' }).getByRole('button', { name: /^SF-COMPACT-001,/ }).click();
    const item = step.name === 'Bill' ? pane.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Glucose', exact: true }) }) : pane.getByLabel('Order product preview').getByRole('listitem').first();
    const action = pane.getByRole('region', { name: 'Order next step' }).getByRole('button', { name: step.action, exact: true });
    if (step.name === 'Bill' && viewport.width === 1024 && viewport.height === 464) {
      // At this zoomed laptop size, confirm the row remains reachable by scrolling the pane.
      await inside(pane, pane.getByText(/Billing sheet/i));
      await inside(pane, pane.getByRole('button', { name: 'Copy for Tally', exact: true }));
      await expect(action).toBeVisible();
      const actionBox = await action.boundingBox();
      const viewportSize = page.viewportSize()!;
      expect(actionBox).not.toBeNull();
      expect(actionBox!.x).toBeGreaterThanOrEqual(0);
      expect(actionBox!.y).toBeGreaterThanOrEqual(0);
      expect(actionBox!.x + actionBox!.width).toBeLessThanOrEqual(viewportSize.width + 1);
      expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(viewportSize.height + 1);
      await item.scrollIntoViewIfNeeded();
      await inside(pane, item);
    } else {
    if (viewport.height >= 900) {
      await expect(pane.getByText('↑ ↓ to navigate', { exact: true })).toBeVisible();
      return;
    }
    await inside(pane, item);
    await inside(pane, action);
    expect(await pane.evaluate(element => element.scrollTop)).toBe(0);
    }
    await testInfo.attach(`${step.name}-compact`, { body: await page.screenshot(), contentType: 'image/png' });

  });
  }
}
