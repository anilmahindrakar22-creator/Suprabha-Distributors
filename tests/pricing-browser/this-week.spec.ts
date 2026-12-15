import { expect, test, type Page } from '@playwright/test';
import type { AccountRow, AccountsResponse } from '../../lib/account-types';
import type { WeekResponse, WeekRow } from '../../lib/this-week';

// Accounts "Signals this week": one request, one reason and one button per lab.
const territoryId = '22222222-2222-4222-8222-222222222222';
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const names = ['Visit Lab', 'Action Lab', 'Signal Lab', 'Upgrade Lab', 'New Lab'];
const rows: AccountRow[] = names.map((name, index) => ({
  id: idOf(index + 1), name, city: 'Pune', appContacts: [],
  owner: { email: 'sales@example.test', territoryId, territoryName: 'West', since: '2026-10-01', version: 1 },
  location: null, lastVisit: null, nextVisitOn: '2027-03-01', lastOrderOn: null,
  class: { state: 'not_available', monthlyPaise: null, window: { from: '2026-07-01', to: '2026-09-30' } },
}));
const accounts = (flags: Partial<AccountsResponse>): AccountsResponse => ({
  accounts: rows, page: { page: 1, pageSize: 50, total: rows.length }, owners: [], territories: [{ id: territoryId, name: 'West' }],
  canAssign: false, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'sales@example.test', today: '2026-12-11',
  classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' }, canSeeInstruments: true, canSeeMyActions: true, ...flags,
});
const week = (over: Partial<WeekRow>[]): WeekResponse => ({
  today: '2026-12-11', more: 0, partial: [], signalsTotal: 3,
  rows: over.map((row, index) => ({ customerId: idOf(index + 1), customerName: names[index], town: 'Pune', reason: 'visit_due', reasonText: '', dueOn: null, button: 'log_visit', targetId: null, alsoCount: 0, ...row })),
});
const mixed = week([
  { reason: 'visit_overdue', reasonText: 'Visit overdue 3 days', dueOn: '2026-12-08', button: 'log_visit' },
  { reason: 'action_due', reasonText: 'Action due Fri: send quote', dueOn: '2026-12-12', button: 'open_action', targetId: idOf(101), alsoCount: 1 },
  { reason: 'signal_jump', reasonText: 'Workload up: Dengue NS1 card 12 → 21 a month', button: 'open_signal', targetId: idOf(102) },
  { reason: 'upgrade_due', reasonText: 'Upgrade: demo due · VITEK 2019', dueOn: '2027-01-20', button: 'open_upgrade', targetId: idOf(103) },
  { reason: 'signal_new_lab', reasonText: 'New lab: record instruments', button: 'record_instruments', targetId: idOf(104) },
]);

async function open(page: Page, weekBody: WeekResponse | ((n: number) => { json: unknown; status?: number }), flags: Partial<AccountsResponse> = {}) {
  const weekRequests: string[] = [];
  await page.route('**/api/power-map**', route => route.fulfill({ json: { contacts: [], links: [], route: null } }));
  await page.route('**/api/my-actions**', route => route.fulfill({ json: { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } }));
  await page.route('**/api/instrument-watch**', route => {
    const view = new URL(route.request().url()).searchParams.get('view');
    return route.fulfill({ json: view === 'lab' ? { customer: { id: rows[0].id, name: 'Lab', town: 'Pune' }, instruments: [], signals: [], labAreas: [] } : { rows: [], total: 0, page: 1, pageSize: 20, openSignals: 0, labAreas: [] } });
  });
  await page.route('**/api/accounts**', route => route.fulfill({ json: accounts(flags) }));
  await page.route('**/api/accounts/week', route => { weekRequests.push(route.request().url()); return route.fulfill(typeof weekBody === 'function' ? (weekBody as (n: number) => { json: unknown })(weekRequests.length) : { json: weekBody }); });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?view=accounts');
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  if (typeof weekBody !== 'function' && weekBody.rows.length === 0 && weekBody.partial.length === 0) {
    await expect(page.locator('section[aria-label="Signals this week"][data-sidebar="false"]')).toHaveCount(weekBody.signalsTotal > 0 ? 1 : 0);
    return weekRequests;
  }
  const toggle = page.getByRole('button', { name: 'Signals this week', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('list', { name: 'Accounts', exact: true }).getByRole('listitem').first()).toBeInViewport();
  if (typeof weekBody === 'function' || weekBody.rows.length > 0 || weekBody.partial.length > 0) await toggle.click();
  return weekRequests;
}
const block = (page: Page) => page.getByRole('region', { name: 'Signals this week' });
const lab = (page: Page) => page.getByRole('region', { name: /lab page$/ });

test('Sales sees mixed rows with one button each, in one request', async ({ page }) => {
  const requests = await open(page, mixed);
  await expect(block(page).getByRole('listitem')).toHaveCount(5);
  for (const label of ['Log a visit for Visit Lab', 'Open action for Action Lab', 'Open signal for Signal Lab', 'Open upgrade for Upgrade Lab', 'Record instruments for New Lab']) {
    await expect(block(page).getByRole('button', { name: label, exact: true })).toHaveCount(1);
  }
  for (const item of await block(page).getByRole('listitem').all()) await expect(item.getByRole('button')).toHaveCount(1);
  await expect(block(page).getByText('Visit overdue 3 days')).toBeVisible();
  await expect(block(page).getByText('Overdue', { exact: true })).toHaveClass(/text-sf-danger/);
  await expect(block(page).getByText('+1 more')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Upgrades due' })).toHaveCount(0);
  expect(requests).toHaveLength(1);
  await block(page).getByRole('button', { name: 'Open all instrument signals', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Instrument signals' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the buttons open the matching tab or flow', async ({ page }) => {
  await open(page, mixed);
  await block(page).getByRole('button', { name: 'Log a visit for Visit Lab', exact: true }).click();
  await expect(lab(page).getByRole('form', { name: 'Log visit', exact: true })).toBeVisible();
  await lab(page).getByRole('button', { name: 'Back to accounts', exact: true }).click();
  await block(page).getByRole('button', { name: 'Open upgrade for Upgrade Lab', exact: true }).click();
  await expect(lab(page).getByRole('tab', { name: 'Instruments', exact: true })).toHaveAttribute('aria-selected', 'true');
  await lab(page).getByRole('button', { name: 'Back to accounts', exact: true }).click();
  await block(page).getByRole('button', { name: 'Open signal for Signal Lab', exact: true }).click();
  await expect(lab(page).getByRole('tab', { name: 'Instruments', exact: true })).toHaveAttribute('aria-selected', 'true');
  await lab(page).getByRole('button', { name: 'Back to accounts', exact: true }).click();
  await block(page).getByRole('button', { name: 'Open action for Action Lab', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Back to accounts', exact: true })).toBeVisible();
  await expect(block(page)).toHaveCount(0);
});

for (const width of [375, 1280]) {
test(`shows the empty state and opens all signals at ${width}px`, async ({ page }) => {
  await open(page, { today: '2026-12-11', rows: [], more: 0, partial: [], signalsTotal: 3 });
  await expect(page.getByRole('button', { name: 'Signals this week', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width, height: 900 });
  await expect(block(page).getByText('Signals this week: nothing due')).toBeVisible();
  await expect(block(page).getByRole('heading')).toHaveCount(0);
  await expect(block(page).getByRole('button', { name: 'Open all instrument signals', exact: true })).toHaveText('All signals (3)');
  await expect(block(page).getByRole('button', { name: 'Open all instrument signals', exact: true })).toBeVisible();
  expect((await block(page).boundingBox())!.height).toBe(44);
  const layout = await page.getByRole('list', { name: 'Accounts', exact: true }).locator('../..').evaluate(element => getComputedStyle(element).display);
  expect(layout).not.toBe('grid');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await block(page).getByRole('button', { name: 'Open all instrument signals', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Instrument signals' })).toBeVisible();
});
}

test('shows "more" under the list', async ({ page }) => {
  await open(page, { ...mixed, more: 7 });
  await expect(block(page).getByText('7 more', { exact: true })).toBeVisible();
});

test('partial state offers a retry that asks again', async ({ page }) => {
  const requests = await open(page, (n: number) => ({ json: n === 1 ? { ...mixed, partial: ['upgrades'] } : mixed }));
  await expect(block(page).getByText('Some items could not load.')).toBeVisible();
  await expect(block(page).getByRole('listitem')).toHaveCount(5);
  await block(page).getByRole('button', { name: 'Try this week again', exact: true }).click();
  await expect(block(page).getByText('Some items could not load.')).toHaveCount(0);
  expect(requests).toHaveLength(2);
});

test('a failed request shows the retry state', async ({ page }) => {
  await open(page, (n: number) => n === 1 ? { status: 502, json: { error: 'down' } } : { json: mixed });
  await expect(block(page).getByRole('button', { name: 'Try this week again', exact: true })).toBeVisible();
  await block(page).getByRole('button', { name: 'Try this week again', exact: true }).click();
  await expect(block(page).getByRole('listitem')).toHaveCount(5);
});

test('management sees Signals this week beside All labs on desktop', async ({ page }) => {
  await open(page, mixed, { canAssign: true, actorEmail: 'manager@example.test' });
  await block(page).getByRole('button', { name: 'Signals this week', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(block(page)).toBeVisible();
  const [weekBox, listBox] = [await block(page).boundingBox(), await page.getByRole('list', { name: 'Accounts', exact: true }).boundingBox()];
  expect(weekBox!.x).toBeGreaterThanOrEqual(listBox!.x + listBox!.width);
  await expect(block(page).getByRole('listitem')).toHaveCount(5);
  expect(await block(page).evaluate(element => getComputedStyle(element).position)).toBe('sticky');
  expect(await block(page).evaluate(element => getComputedStyle(element).overflowY)).toBe('auto');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('phone bar counts rows and more, and expands without horizontal overflow', async ({ page }) => {
  await open(page, { ...mixed, more: 7 });
  const toggle = block(page).getByRole('button', { name: 'Signals this week', exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('Signals this week · 12');
  await expect(toggle).toContainText('1 overdue');
  await expect(block(page).getByRole('list', { name: 'Signals this week list' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Accounts', exact: true }).getByRole('listitem').first()).toBeInViewport();
  expect(await toggle.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(block(page).getByRole('listitem')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
