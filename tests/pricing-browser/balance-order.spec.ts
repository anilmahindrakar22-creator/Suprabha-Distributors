import { expect, test, type Page } from '@playwright/test';
import type { OrderCommand, OrderSummary } from '../../lib/order-types';
import { filterOrders } from '../../lib/order-types';
import { orderBootstrap, orderLine, orderSummary } from '../fixtures/api-builders';
import { nullMoney, OPERATIONS_MONEY_KEY } from './fixtures/role-no-money';

const parentId = '61000000-0000-4000-8000-000000000011';
const balanceId = '61000000-0000-4000-8000-000000000012';
const parentNumber = 'SF-BAL-001';
const balanceNumber = 'SF-BAL-001-B1';
const moneyText = /[₹$€£]|\b(?:INR|USD|currency|rates?|amounts?|costs?|prices?|margins?|GP)\b/i;

type PackingCommand = Extract<OrderCommand, { action: 'save_fulfilment' | 'transition_order' }>;

function packingOrder(overrides: Partial<OrderSummary> = {}) {
  const now = new Date().toISOString();
  return orderSummary({
    id: parentId,
    orderNumber: parentNumber,
    status: 'confirmed',
    pricingState: 'approved',
    createdAt: now,
    updatedAt: now,
    totalQuantity: 5,
    lines: [orderLine({ tallyKey: 'GLUCOSE', itemName: 'Glucose', quantity: 5, fulfilledQuantity: 0 })],
    ...overrides,
  });
}

async function mockOperationsOrders(page: Page, initialOrders: OrderSummary[]) {
  let orders = initialOrders;
  const commands: PackingCommand[] = [];
  await page.route('**/api/orders**', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      const command = request.postDataJSON() as PackingCommand;
      commands.push(command);
      const order = orders.find(order => order.id === command.payload.orderId);
      if (!order) return route.fulfill({ status: 404, json: { error: 'Order not found' } });
      const next: OrderSummary = { ...order, version: order.version + 1 };
      if (command.action === 'transition_order') next.status = command.payload.toStatus;
      if (command.action === 'save_fulfilment') {
        next.lines = order.lines.map(line => {
          const fulfilledQuantity = command.payload.lines.find(packed => packed.tallyKey === line.tallyKey)?.fulfilledQuantity ?? 0;
          return { ...line, fulfilledQuantity, ...(command.payload.shortfallAction ? { originalQuantity: line.quantity, quantity: fulfilledQuantity } : {}) };
        });
        next.totalQuantity = next.lines.reduce((sum, line) => sum + line.quantity, 0);
        if (command.payload.shortfallAction === 'balance') {
          next.balanceOrders = [{ id: balanceId, orderNumber: balanceNumber, status: 'confirmed' }];
          const lines = order.lines.flatMap((line, index) => {
            const quantity = line.quantity - Number(next.lines[index].fulfilledQuantity);
            return quantity > 0 ? [{ ...line, quantity, fulfilledQuantity: 0 }] : [];
          });
          orders = [...orders, packingOrder({ id: balanceId, orderNumber: balanceNumber, parentOrderId: order.id, parentOrderNumber: order.orderNumber, balanceSeq: 1, lines, totalQuantity: lines.reduce((sum, line) => sum + line.quantity, 0) })];
        }
      }
      orders = orders.map(order => order.id === next.id ? next : order);
      return route.fulfill({ json: { orderId: next.id, status: next.status, version: next.version,
        ...(command.action === 'save_fulfilment' && command.payload.shortfallAction === 'balance' ? { balanceOrder: { id: balanceId, orderNumber: balanceNumber } } : {}),
      } });
    }

    const { searchParams } = new URL(request.url());
    if (searchParams.has('detailsFor')) return route.fulfill({ json: { exceptions: [], installations: [] } });
    if (searchParams.has('eventsFor')) return route.fulfill({ json: { events: [] } });
    const matching = filterOrders(orders, searchParams.get('query') || '', searchParams.get('status') || 'open');
    return route.fulfill({ json: nullMoney(orderBootstrap({
      actor: { email: 'operations@example.test', role: 'operations', roles: ['operations'] },
      snapshot: { company: 'TEST', fetchedAt: new Date().toISOString(), catalog: [] },
      orders: matching,
      pagination: { total: matching.length, page: 1, pageCount: 1, pageSize: 20 },
    }), OPERATIONS_MONEY_KEY) });
  });
  return commands;
}

async function selectOrder(page: Page, orderNumber: string) {
  await page.getByRole('button', { name: new RegExp(`^${orderNumber},`) }).click();
  return page.getByRole('dialog', { name: `Order ${orderNumber}`, exact: true })
    .or(page.getByLabel('Selected order workspace', { exact: true }));
}

async function openPackingForm(page: Page, order = packingOrder()) {
  const commands = await mockOperationsOrders(page, [order]);
  await page.goto('/?view=orders-workspace');
  const detail = await selectOrder(page, order.orderNumber);
  const bar = detail.getByRole('region', { name: 'Order next step', exact: true });
  await bar.getByRole('button', { name: 'Packed with shortage…', exact: true }).click();
  return {
    detail,
    commands,
    quantity: bar.getByLabel(/Packed quantity for Glucose/),
    decision: bar.getByRole('group', { name: 'What happens to the rest?', exact: true }),
    radios: bar.getByRole('radio'),
    save: bar.getByRole('button', { name: 'Save and mark packed', exact: true }),
  };
}

test('short pack defaults to a balance order and saves that choice', async ({ page }) => {
  const { commands, quantity, decision, save } = await openPackingForm(page);
  await quantity.fill('3');
  await expect(decision.locator('legend')).toHaveText('What happens to the rest?');
  await expect(decision.getByRole('radio', { name: /^Balance to follow/ })).toBeChecked();
  await expect(decision.getByRole('radio', { name: /^Cancel the rest/ })).not.toBeChecked();
  await save.click();

  await expect.poll(() => commands.length).toBe(2);
  expect(commands[0]).toMatchObject({
    action: 'save_fulfilment',
    payload: { orderId: parentId, expectedVersion: 1, shortfallAction: 'balance', lines: [{ tallyKey: 'GLUCOSE', fulfilledQuantity: 3 }] },
  });
  expect(commands[1]).toMatchObject({ action: 'transition_order', payload: { orderId: parentId, expectedVersion: 2, toStatus: 'packed' } });
  await expect(page.getByText('SF-BAL-001 packed. Balance order SF-BAL-001-B1 created.', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Balance order SF-BAL-001-B1 · Waiting for stock', exact: true })).toBeVisible();
});

for (const balanceSeq of [undefined, 1, 2, 3]) {
  test(`balance follow-up reason at sequence ${balanceSeq ?? 'root'}`, async ({ page, isMobile }) => {
    await page.setViewportSize({ width: isMobile ? 375 : 1280, height: 800 });
    const order = balanceSeq === undefined ? packingOrder() : packingOrder({ id: balanceId, orderNumber: `${parentNumber}-B${balanceSeq}`, parentOrderId: parentId, parentOrderNumber: parentNumber, balanceSeq });
    const { commands, quantity, decision, save } = await openPackingForm(page, order);
    await quantity.fill('3');
    const reason = decision.getByLabel('Why is this short again?', { exact: true });
    if (balanceSeq === undefined || balanceSeq < 2) {
      await expect(decision.getByRole('textbox')).toHaveCount(0);
      await expect(save).toBeEnabled();
      return;
    }
    await expect(reason).toBeVisible();
    await expect(reason).toHaveAttribute('required', '');
    await expect(reason).toHaveAttribute('maxlength', '300');
    await expect(save).toBeDisabled();
    await reason.fill(' ab ');
    await expect(save).toBeDisabled();
    await reason.fill('  Stock pending  ');
    await expect(save).toBeEnabled();
    await decision.getByRole('radio', { name: /^Cancel the rest/ }).check();
    await expect(decision.getByLabel('Reason', { exact: true })).toBeVisible();
    await decision.getByRole('radio', { name: /^Balance to follow/ }).check();
    await save.click();
    await expect.poll(() => commands.length).toBe(2);
    expect(commands[0]).toMatchObject({ action: 'save_fulfilment', payload: { shortfallAction: 'balance', shortfallReason: 'Stock pending' } });
  });
}

test('packing surfaces the server third-split reason error', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 375 : 1280, height: 800 });
  const { quantity, save } = await openPackingForm(page);
  await page.route('**/api/orders**', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { error: 'A reason is needed from the third split', code: '22023' } })
    : route.fallback());
  await quantity.fill('3');
  await save.click();
  await expect(page.getByText('A reason is needed from the third split', { exact: true }).first()).toBeVisible();
});

test('original and balances search, split history and backlog filter', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 375 : 1280, height: 800 });
  const parent = packingOrder({ status: 'delivered', totalQuantity: 3,
    lines: [orderLine({ tallyKey: 'GLUCOSE', itemName: 'Glucose', quantity: 3, fulfilledQuantity: 3, originalQuantity: 5 })],
    balanceOrders: [{ id: balanceId, orderNumber: balanceNumber, status: 'confirmed' }],
  });
  const balance = packingOrder({ id: balanceId, orderNumber: balanceNumber, parentOrderId: parentId, parentOrderNumber: parentNumber, balanceSeq: 1 });
  await mockOperationsOrders(page, [parent, balance]);
  await page.goto('/?view=orders-workspace');
  await page.getByRole('button', { name: /^Filters/ }).click();
  const status = page.locator('#order-status');
  await expect(status.locator('option[value="backlog"]')).toHaveText('Backlog (balance orders)');
  await status.selectOption('backlog');
  await expect(page.getByRole('button', { name: new RegExp(`^${parentNumber},`) })).toHaveCount(0);
  const balanceDetail = await selectOrder(page, balanceNumber);
  await balanceDetail.getByText('View order details', { exact: true }).click();
  await expect(balanceDetail.locator('details').filter({ hasText: 'View order details' }).getByText(`Balance of ${parentNumber}`, { exact: true })).toBeVisible();
  await balanceDetail.getByRole('button', { name: 'Show original and balances', exact: true }).click();
  await expect(page.getByPlaceholder('Search orders', { exact: true })).toHaveValue(parentNumber);
  await expect(status).toHaveValue('all');
  await expect(page.getByRole('button', { name: new RegExp(`^${balanceNumber},`) })).toBeVisible();
  const parentDetail = await selectOrder(page, parentNumber);
  await parentDetail.getByText('View order details', { exact: true }).click();
  const history = parentDetail.getByRole('table', { name: 'Split history', exact: true });
  await expect(history.getByRole('columnheader')).toHaveText(['Product', 'Ordered', 'Packed', 'Balance']);
  await expect(history.getByRole('cell')).toHaveText(['5', '3', '2']);
  expect(await history.innerText()).not.toMatch(moneyText);
  await parentDetail.getByRole('button', { name: 'Show original and balances', exact: true }).click();
  await expect(page.getByPlaceholder('Search orders', { exact: true })).toHaveValue(parentNumber);
  await expect(status).toHaveValue('all');
  await expect(page.getByRole('button', { name: new RegExp(`^${parentNumber},`) })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`^${balanceNumber},`) })).toBeVisible();
});

test('cancelling the rest requires a trimmed reason of 3 to 300 characters', async ({ page }) => {
  const { commands, quantity, decision, save } = await openPackingForm(page);
  await quantity.fill('3');
  await decision.getByRole('radio', { name: /^Cancel the rest/ }).check();
  const reason = decision.getByLabel('Reason', { exact: true });
  await expect(reason).toHaveAttribute('required', '');
  await expect(reason).toHaveAttribute('maxlength', '300');
  await expect(save).toBeDisabled();
  await reason.fill('   ');
  await expect(save).toBeDisabled();
  await reason.fill('  No  ');
  await expect(save).toBeDisabled();
  expect(commands).toHaveLength(0);

  await reason.fill('x'.repeat(300));
  await expect(save).toBeEnabled();
  await reason.fill('  No.  ');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => commands.length).toBe(2);
  expect(commands[0]).toMatchObject({ action: 'save_fulfilment', payload: { shortfallAction: 'cancel', shortfallReason: 'No.' } });
});

test('full pack hides the shortfall choices and omits both shortfall fields', async ({ page }) => {
  const { commands, quantity, decision, radios, save } = await openPackingForm(page);
  await expect(quantity).toHaveValue('5');
  await expect(radios).toHaveCount(0);
  await quantity.fill('3');
  await decision.getByRole('radio', { name: /^Cancel the rest/ }).check();
  await decision.getByLabel('Reason', { exact: true }).fill('Customer declined the remainder');
  await quantity.fill('5');
  await expect(radios).toHaveCount(0);
  await save.click();

  await expect.poll(() => commands.length).toBe(2);
  expect(commands[0]).toMatchObject({ action: 'save_fulfilment', payload: { lines: [{ tallyKey: 'GLUCOSE', fulfilledQuantity: 5 }] } });
  expect(commands[0].payload).not.toHaveProperty('shortfallAction');
  expect(commands[0].payload).not.toHaveProperty('shortfallReason');
});

test('Packed · all items sends no shortfall fields', async ({ page }) => {
  const commands = await mockOperationsOrders(page, [packingOrder()]);
  await page.goto('/?view=orders-workspace');
  const detail = await selectOrder(page, parentNumber);
  await detail.getByRole('button', { name: 'Packed · all items', exact: true }).click();
  await expect.poll(() => commands.length).toBe(2);
  expect(commands[0].payload).not.toHaveProperty('shortfallAction');
  expect(commands[0].payload).not.toHaveProperty('shortfallReason');
});

test('split parents lock line editing while normal and balance orders remain editable', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 375 : 1280, height: 800 });
  const parent = packingOrder({
    status: 'packed',
    totalQuantity: 3,
    lineCount: 2,
    lines: [
      orderLine({ tallyKey: 'GLUCOSE', itemName: 'Glucose', quantity: 3, fulfilledQuantity: 3, originalQuantity: 5 }),
      orderLine({ tallyKey: 'ITEM-B', itemName: 'Test strips', quantity: 0, fulfilledQuantity: 0, originalQuantity: 2 }),
    ],
  });
  const normal = packingOrder({ id: '61000000-0000-4000-8000-000000000013', orderNumber: 'SF-NORMAL-001' });
  const balance = packingOrder({ id: balanceId, orderNumber: balanceNumber, parentOrderId: parentId, parentOrderNumber: parentNumber, balanceSeq: 1 });
  await mockOperationsOrders(page, [parent, normal, balance]);
  await page.goto('/?view=orders-workspace');

  const detail = await selectOrder(page, parentNumber);
  await detail.getByText('View order details', { exact: true }).click();
  await expect(detail.getByText('Quantities are locked: the rest of this order moved to a balance order.', { exact: true })).toBeVisible();
  await expect(detail.getByRole('button', { name: /Edit order/ })).toHaveCount(0);
  await expect(detail.getByRole('spinbutton')).toHaveCount(0);
  await expect(detail.getByRole('button', { name: '+ Add activity note', exact: true })).toBeVisible();

  // Separate address edits remain available and retain the zero ordered quantity.
  await detail.getByRole('button', { name: '+ Fulfilment details', exact: true }).click();
  await expect(detail.getByLabel('Delivery address', { exact: true })).toBeVisible();
  const zeroLine = detail.locator('div.grid').filter({ has: page.getByRole('spinbutton') }).filter({ hasText: 'Test strips' });
  await expect(zeroLine).toContainText('Ordered 0');
  await expect(zeroLine.getByRole('spinbutton')).toHaveValue('0');
  await expect(zeroLine.getByRole('spinbutton')).toHaveAttribute('max', '0');

  for (const order of [normal, balance]) {
    const selected = page.getByRole('dialog').or(page.getByLabel('Selected order workspace', { exact: true }));
    const back = selected.getByRole('button', { name: 'Back to orders', exact: true });
    if (await back.isVisible()) await back.click();
    const editable = await selectOrder(page, order.orderNumber);
    await editable.getByText('View order details', { exact: true }).click();
    await expect(editable.getByText('Quantities are locked:', { exact: false })).toHaveCount(0);
    await editable.getByRole('button', { name: '+ Edit order', exact: true }).click();
    await expect(editable.getByLabel('Glucose', { exact: true })).toHaveValue('5');
    await expect(editable.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
  }
});

test('Operations sees the parent and waiting balance order details without money', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 375 : 1280, height: 800 });
  await page.clock.setFixedTime(new Date('2026-12-16T06:00:00Z'));
  const createdAt = '2026-12-13T06:00:00Z';
  const parent = packingOrder({
    status: 'packed',
    totalQuantity: 3,
    lines: [orderLine({ tallyKey: 'GLUCOSE', itemName: 'Glucose', quantity: 3, fulfilledQuantity: 3, originalQuantity: 5 })],
    balanceOrders: [{ id: balanceId, orderNumber: balanceNumber, status: 'confirmed' }],
  });
  const balance = packingOrder({
    id: balanceId,
    orderNumber: balanceNumber,
    parentOrderId: parentId,
    parentOrderNumber: parentNumber,
    balanceSeq: 1,
    createdAt,
    updatedAt: createdAt,
    totalQuantity: 2,
    lines: [orderLine({ tallyKey: 'GLUCOSE', itemName: 'Glucose', quantity: 2, fulfilledQuantity: 0 })],
  });
  await mockOperationsOrders(page, [parent, balance]);
  await page.goto('/?view=orders-workspace');

  const parentRow = page.getByRole('button', { name: new RegExp(`^${parentNumber},`) });
  await expect(parentRow).toContainText('3 of 5 qty');
  const parentDetail = await selectOrder(page, parentNumber);
  const orderedHeader = parentDetail.getByText('Ordered quantity', { exact: true }).locator('..');
  await expect(orderedHeader.locator('p').nth(1)).toHaveText('5');
  await expect(orderedHeader.getByText('Packed 3', { exact: true })).toHaveCount(1);
  if (isMobile) {
    await expect(parentDetail.getByText(/3 of 5 qty/)).toBeVisible();
  } else {
    await expect(orderedHeader).toBeVisible();
    await expect(orderedHeader.getByText('Packed 3', { exact: true })).toBeVisible();
  }
  await expect(parentDetail.getByText('Balance order SF-BAL-001-B1 · Waiting for stock', { exact: true })).toBeVisible();
  expect(await parentDetail.innerText()).not.toMatch(moneyText);

  const back = parentDetail.getByRole('button', { name: 'Back to orders', exact: true });
  if (await back.isVisible()) await back.click();
  const balanceDetail = await selectOrder(page, balanceNumber);
  await expect(balanceDetail.getByText('Balance of SF-BAL-001', { exact: true })).toBeVisible();
  await expect(balanceDetail.getByText('Waiting for stock · 3 days', { exact: true })).toBeVisible();
  await expect(balanceDetail).not.toContainText('No progress');
  expect(await balanceDetail.innerText()).not.toMatch(moneyText);
  await balanceDetail.getByRole('button', { name: 'Balance of SF-BAL-001', exact: true }).click();
  await expect(page.getByText('Balance order SF-BAL-001-B1 · Waiting for stock', { exact: true })).toBeVisible();
});
