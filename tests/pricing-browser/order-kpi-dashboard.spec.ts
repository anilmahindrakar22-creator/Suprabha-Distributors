import { expect, test, type Page } from '@playwright/test';
import { report, type OrderKpiReport } from '../../lib/order-kpi';

function full(): OrderKpiReport {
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
  return data;
}
async function fixture(page: Page, data = full(), role = 'administrator', fails = false) {
  let reads = 0;
  await page.route('**/api/me', route => route.fulfill({ json: { roles: [role] } }));
  await page.route('**/api/push-subscription**', route => route.fulfill({ json: { enabled: false, publicKey: '' } }));
  await page.route('**/api/today**', route => route.fulfill({ json: { policyVersion: 'today-v1', generatedAt: data.asOf, coverageCertified: true, unblock: { total: 0, rows: [] }, grow: { total: 0, rows: [] } } }));
  await page.route('**/api/order-kpi', route => { reads++; return route.fulfill({ status: fails ? 503 : 200, json: fails ? { error: 'Unavailable' } : data }); });
  await page.goto(`/?view=frame&role=${role}&roles=${role}`);
  const entry = page.getByRole('button', { name: 'KPIs', exact: true });
  if (role === 'sales') {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await expect(entry).toHaveCount(0);
    expect(reads).toBe(0);
    return { recover: () => { fails = false; }, reads: () => reads };
  }
  if (!await entry.isVisible()) await page.getByRole('button', { name: 'More', exact: true }).click();
  await entry.click();
  return { recover: () => { fails = false; }, reads: () => reads };
}
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 375, height: 812 }); });
for (const width of [375, 1280]) for (const count of [0, 2]) test(`balance waiting ${count} at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const data = full();
  data.balancesWaiting = { count, oldestDays: count ? 9 : null };
  await fixture(page, data, 'operations');
  const dashboard = page.locator('[data-surface="kpis"]');
  const card = dashboard.getByRole('region', { name: 'Order fill rate', exact: true });
  if (count) await expect(card).toContainText('Balances waiting for stock: 2 · oldest 9 days');
  else await expect(card).not.toContainText('Balances waiting for stock');
  await expect(dashboard).not.toContainText('₹');
  await expect(dashboard).not.toContainText(/amount|price|margin|revenue/i);
});
for (const width of [375, 1280]) test(`target states at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const data = full();
  data.sameDayDispatch = { numerator: 6, denominator: 10, percent: 60 };
  await fixture(page, data, 'operations');
  const dashboard = page.locator('[data-surface="kpis"]');
  await expect(dashboard.getByRole('region', { name: 'Order fill rate', exact: true })).toContainText('Target 95% or more');
  const dispatch = dashboard.getByRole('region', { name: 'Order to first dispatch', exact: true });
  for (const text of ['typical order (median)', 'orders leave within this time', 'Under 4 hours: 3', 'Target 70% or more']) await expect(dispatch).toContainText(text);
  await expect(dispatch.locator('[data-target-status="missed"]')).toHaveText('Below target');
  for (const label of ['On target', 'Below target', 'Too early to judge']) await expect(dashboard.getByText(label, { exact: true })).toHaveCount(1);
  await expect(dashboard.getByRole('region', { name: 'Corrections', exact: true })).toContainText('based on 2 reviewed orders');
  await expect(dashboard.getByRole('region', { name: 'Tally check', exact: true }).locator('[data-target-status]')).toHaveCount(0);
  await expect(dashboard.locator('[data-target-tick]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
for (const width of [375, 1280]) test(`full report at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await fixture(page);
  const dashboard = page.locator('[data-surface="kpis"]');
  await expect(dashboard.getByRole('region', { name: 'Orders', exact: true })).toContainText('12 orders');
  await expect(dashboard).toContainText('Real orders from 16 Dec 2026');
  await expect(dashboard).toContainText('5.5 h'); await expect(dashboard).toContainText('2.3 days');
  const dispatch = dashboard.getByRole('region', { name: 'Order to first dispatch', exact: true });
  for (const text of ['Typical', '9 in 10', 'typical order (median)', 'orders leave within this time', 'Under 4 hours: 3', '4 to 24 hours: 5', '1 to 2 days: 0', 'Over 2 days: 2', '10 orders · 2 missing evidence', 'Target 70% or more']) await expect(dispatch).toContainText(text);
  await expect(dispatch.locator('[data-target-status="met"]')).toHaveText('On target');
  await expect(dispatch).not.toContainText('overnight');
  expect(await dispatch.evaluate(card => card.scrollWidth - card.clientWidth)).toBeLessThanOrEqual(0);
  await expect(dashboard).toContainText('age unknown'); await expect(dashboard).toContainText('2 missing evidence');
  await expect(dashboard).not.toContainText('\u20b9');
  for (const title of ['Orders', 'Order to first dispatch', 'Orders per day', 'Waiting between steps', 'Open orders by status', 'Tally check']) {
    await expect(dashboard.getByRole('region', { name: title, exact: true }).locator('[data-graphic]')).toHaveCount(1);
  }
  for (const title of ['Corrections', 'Order fill rate']) await expect(dashboard.getByRole('region', { name: title, exact: true }).locator('[data-graphic]')).toHaveCount(2);
  for (const text of ['Lines packed in full: 19 of 20', 'Average line fill 97.5%', 'Orders packed in full: 9 of 10', 'Dispatched the same day: 7 of 10 (70%)', 'Today: 5 placed, 5 dispatched', 'Corrections by step']) await expect(dashboard).toContainText(text);
  await expect(dashboard).toContainText('Test item: 1 order');
  await expect(dashboard).not.toContainText('1 orders');
  await expect(dashboard).toContainText('Packed: 2 orders');
  if (width === 375) {
    const dailyCard = dashboard.getByRole('region', { name: 'Orders per day', exact: true });
    expect(await dailyCard.evaluate(card => card.scrollWidth - card.clientWidth)).toBeLessThanOrEqual(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(state.reads()).toBe(1);
  await dashboard.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(state.reads).toBe(2);
});
test('not started', async ({ page }) => {
  const data = full(); data.started = false; await fixture(page, data);
  await expect(page.getByRole('region', { name: 'Starts 16 Dec 2026' })).toBeVisible();
  await expect(page.locator('[data-surface="kpis"] section')).toHaveCount(1);
});
test('no orders', async ({ page }) => {
  const data = full(); data.cohort.orders = 0; await fixture(page, data);
  await expect(page.getByText('No real orders yet.', { exact: true })).toBeVisible();
  await expect(page.locator('[data-surface="kpis"] section')).toHaveCount(1);
});
test('missing samples and percents', async ({ page }) => {
  const data = full(); data.orderToFirstDispatch.sample = 0; data.orderRework.denominator = 0; data.stockShortage.denominator = 0;
  data.orderToFirstDispatch.speedBands = data.orderToFirstDispatch.speedBands.map(row => ({ ...row, orders: 0 }));
  data.sameDayDispatch = { numerator: 0, denominator: 0, percent: null };
  data.orderFill.lines = { numerator: 0, denominator: 0, percent: null };
  await fixture(page, data);
  const dashboard = page.locator('[data-surface="kpis"]');
  for (const text of ['No dispatched orders yet', 'No orders reviewed yet', 'No packed orders yet']) await expect(dashboard.getByText(text, { exact: true })).toBeVisible();
  const dispatch = dashboard.getByRole('region', { name: 'Order to first dispatch', exact: true });
  await expect(dispatch.locator('[data-graphic], [data-target-status]')).toHaveCount(0);
  await expect(dispatch).not.toContainText('typical order (median)');
  await expect(dashboard.getByRole('region', { name: 'Tally check' })).toContainText('—');
  await expect(dashboard).not.toContainText('0 h');
});
for (const eligible of [false, true]) test(`bars eligible ${eligible}`, async ({ page }) => {
  const data = full(); data.handoffChartEligible = eligible; data.cohort.completeStandardOrders = eligible ? 30 : 29;
  await fixture(page, data);
  const section = page.getByRole('region', { name: 'Waiting between steps' });
  await expect(section.locator('[data-bar]')).toHaveCount(4);
  if (!eligible) await expect(section).toContainText('Early read: based on 29 of 30 orders with every step recorded');
  else await expect(section).not.toContainText('Early read');
});
test('failed read retries without figures', async ({ page }) => {
  const state = await fixture(page, full(), 'administrator', true);
  const dashboard = page.locator('[data-surface="kpis"]');
  await expect(dashboard.getByRole('alert')).toContainText('KPIs could not be loaded.');
  await expect(dashboard.getByRole('region', { name: 'Orders', exact: true })).toHaveCount(0);
  state.recover(); await dashboard.getByRole('button', { name: 'Retry' }).click();
  await expect(dashboard.getByRole('region', { name: 'Orders', exact: true })).toBeVisible();
});
test('sales has no KPI entry', async ({ page }) => { await fixture(page, full(), 'sales'); });
