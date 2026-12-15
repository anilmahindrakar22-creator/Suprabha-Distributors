import { expect, test, type Page } from '@playwright/test';
import type { AccountRow, AccountsResponse } from '../../lib/account-types';
import { openDataHealth } from './data-health-helpers';

// Accounts redesign, part 1: a page per lab with tabs, List/Map switch, Filter sheet, management tools in Growth.
const territoryId = '22222222-2222-4222-8222-222222222222';
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows: AccountRow[] = Array.from({ length: 30 }, (_, index) => ({
  id: idOf(index + 1), name: `Lab ${String(index + 1).padStart(2, '0')}`, city: 'Pune', tier: index === 1 ? 'untiered' : 'gold', appContacts: [],
  owner: { email: 'sales@example.test', territoryId, territoryName: 'West', since: '2026-10-01', version: 1 },
  location: null, lastVisit: null, nextVisitOn: '2026-10-21', lastOrderOn: null,
  class: { state: 'not_available', monthlyPaise: null, window: { from: '2026-07-01', to: '2026-09-30' } },
}));
const response = (flags: Partial<AccountsResponse>): AccountsResponse => ({
  tierMonth: '2026-10-01', accounts: rows, page: { page: 1, pageSize: 50, total: rows.length },
  owners: [{ email: 'sales@example.test', name: 'Salesperson' }], territories: [{ id: territoryId, name: 'West' }],
  canAssign: false, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'sales@example.test', today: '2026-10-14',
  classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' }, ...flags,
});
const management: Partial<AccountsResponse> = { canAssign: true, canSeeInstruments: true, canSeeProspects: true, canSeeMyActions: true, canSeePowerMap: true, actorEmail: 'manager@example.test' };
const sales: Partial<AccountsResponse> = { canSeeInstruments: true, canSeeProspects: true, canSeeMyActions: true, canSeePowerMap: true };
const operations: Partial<AccountsResponse> = { canSeeMyActions: true, actorEmail: 'ops@example.test' };

async function openAccounts(page: Page, flags: Partial<AccountsResponse>) {
  await page.route('**/api/power-map**', route => route.fulfill({ json: { contacts: [], links: [], route: null } }));
  await page.route('**/api/instrument-watch**', route => route.fulfill({ json: { rows: [], total: 0, instruments: [], signals: [] } }));
  await page.route('**/api/accounts**', route => route.fulfill({ json: response(flags) }));
  await page.route('**/api/accounts/week', route => route.fulfill({ json: { today: '2026-10-14', rows: [], more: 0, partial: [], signalsTotal: 0 } }));
  await page.goto('/?view=accounts');
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  await expect(page.getByText('Loading accounts…')).toHaveCount(0);
  if (flags.canSeeMyActions) {
    const empty = page.locator('section[aria-label="Signals this week"]');
    await expect(empty).toHaveCount(0);
    expect(await page.getByRole('list', { name: 'Accounts', exact: true }).locator('../..').evaluate(element => getComputedStyle(element).display)).not.toBe('grid');
  }
}
const lab = (page: Page) => page.getByRole('region', { name: /lab page$/ });
const scroller = (page: Page) => page.locator('section[aria-label="Accounts"]').locator('xpath=..');
const rowButton = (page: Page, name: string) => page.getByRole('list', { name: 'Accounts', exact: true }).getByRole('heading', { name, exact: true }).getByRole('button');

for (const width of [375, 1280]) {
  test(`nothing due with zero signals renders no Signals this week at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openAccounts(page, management);
    await expect(page.locator('section[aria-label="Signals this week"]')).toHaveCount(0);
    await expect(page.getByText('Signals this week: nothing due')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open all instrument signals', exact: true })).toHaveCount(0);
  });
}

test('phone: a row opens a full-screen lab page with five tabs and Back keeps the list scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openAccounts(page, management);
  await expect(page.getByRole('list', { name: 'Accounts', exact: true }).locator('[data-tier=gold]').first()).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Lab 02' }).locator('[data-tier]')).toHaveCount(0);
  await rowButton(page, 'Lab 20').scrollIntoViewIfNeeded();
  const before = await scroller(page).evaluate(element => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  await rowButton(page, 'Lab 20').click();
  await expect(lab(page)).toBeVisible();
  const box = await lab(page).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(370);
  expect(box!.height).toBeGreaterThanOrEqual(800);
  await expect(lab(page).getByRole('tablist', { name: 'Lab sections' }).getByRole('tab')).toHaveText(['Overview', 'People', 'Instruments', 'Visits', 'Wallet']);
  await lab(page).getByRole('tab', { name: 'People', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(lab(page).getByRole('tab', { name: 'Instruments', exact: true })).toHaveAttribute('aria-selected', 'true');
  await lab(page).getByRole('button', { name: 'Back to accounts', exact: true }).click();
  await expect(lab(page)).toHaveCount(0);
  await expect.poll(() => scroller(page).evaluate(element => element.scrollTop)).toBeCloseTo(before, -1);
  await expect(rowButton(page, 'Lab 20')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('desktop: a row opens the lab as a side panel next to the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openAccounts(page, management);
  const firstRow = page.getByRole('list', { name: 'Accounts', exact: true }).getByRole('listitem').first();
  const content = page.locator('section[aria-label="Accounts"]');
  expect((await firstRow.boundingBox())!.y - (await content.boundingBox())!.y).toBeLessThan(260);
  await rowButton(page, 'Lab 03').click();
  await expect(lab(page)).toBeVisible();
  const list = page.getByRole('list', { name: 'Accounts', exact: true });
  await expect(list).toBeVisible();
  const [listBox, labBox] = [await list.boundingBox(), await lab(page).boundingBox()];
  expect(labBox!.x).toBeGreaterThanOrEqual(listBox!.x + listBox!.width - 1);
  expect(labBox!.width).toBeLessThan(560);
  await rowButton(page, 'Lab 04').click();
  await expect(lab(page).getByRole('heading', { name: 'Lab 04 details', exact: true })).toBeVisible();
});

test('a row shows one line and one button; the button opens the lab with the visit form', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openAccounts(page, sales);
  const row = page.getByRole('list', { name: 'Accounts', exact: true }).getByRole('listitem').first();
  await expect(row.locator('p')).toHaveText('Pune · Gold · Next visit 21 Oct');
  await expect(row.getByText('Gold', { exact: true })).toBeVisible();
  await expect(row.getByText('Next visit 21 Oct', { exact: true })).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(2); // the name (opens the lab) and the one action
  await row.getByRole('button', { name: 'Log visit for Lab 01', exact: false }).click();
  await expect(lab(page).getByRole('form', { name: 'Log visit', exact: true })).toBeVisible();
});

test('list and map switch, and Not yet buying lives in the Filter sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route('**/api/customer-map**', route => route.fulfill({ json: { customers: [], groups: [], generatedAt: '2026-10-14T00:00:00Z' } }));
  await openAccounts(page, management);
  for (const name of ['Prospects', 'Links', 'Item areas', 'Link to Tally']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'More account views', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'My actions', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Refine accounts' });
  await expect(sheet.getByLabel('Tier', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Power Map', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Owner', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Territory', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Tiers as of Oct 2026')).toBeVisible();
  const tierRequest = page.waitForRequest(request => request.url().includes('/api/accounts?') && new URL(request.url()).searchParams.get('tier') === 'gold');
  await sheet.getByLabel('Tier', { exact: true }).selectOption('gold');
  await tierRequest;
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clear Tier: Gold', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear Tier: Gold', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Clear Tier: Gold', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Map', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('list', { name: 'Accounts', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Accounts', exact: true })).toBeVisible();
});

test('management: Data health in Growth holds the moved tools and Accounts holds none of them', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route('**/api/data-checks', route => route.fulfill({ json: {
    view: 'data_checks', asOf: '2026-11-18', unlinkedLedgers: { count: 1, ofBuying: 10, top: [{ name: 'Test ledger 1', lastSaleOn: '2026-11-17' }] },
    noPinCode: { count: 0, ofBuying: 10, top: [] }, itemsNotInStockFlow: { count: 0, ofSold: 42 }, freshness: { salesThrough: '2026-11-17', itemListReadAt: '2026-11-18T04:30:00Z' },
  } }));
  await page.route('**/api/data-speed**', route => route.fulfill({ json: { statsAvailable: true, statsResetAt: '2026-11-01T00:00:00Z', windowFrom: '2026-11-11T00:00:00Z', reads: [], budget: { meanMs: 1000, maxMs: 3000 }, lastImportAt: new Date().toISOString(), lastRebuildAt: '2026-11-18T04:30:00Z', exceptions: [], snapshotCount: 0 } }));
  await page.route('**/api/go-live', route => route.fulfill({ json: {
    weeks: ['2026-11-23', '2026-11-16', '2026-11-09', '2026-11-02', '2026-10-26'].map(weekStart => ({ weekStart, ordersEntered: 2, ordersLinkedToTally: 1, tallySaleInvoices: 0, visitsLogged: 3, activePeople: 1 })),
    people: [{ email: 'staff@example.test', roles: ['management'], actionsThisWeek: 4, ordersThisWeek: 2, visitsThisWeek: 3, lastActionAt: null }], membersByRole: { sales: 0, operations: 0, warehouse: 0, accounts: 0, billing: 0, management: 1, administrator: 0, viewer: 0 }, generatedAt: '2026-11-26T00:00:00Z',
  } }));
  await page.route('**/api/customer-links**', route => route.fulfill({ json: { companyId: null, sourceVersion: null, rows: [], waiting: true } }));
  const health = await openDataHealth(page);
  await expect(health!.locator('summary').filter({ hasText: /^Data checks/ })).toBeVisible();
  await expect(health!.getByRole('region', { name: 'Data and speed', exact: true })).toBeVisible();
  await expect(health!.getByRole('region', { name: 'Go-live', exact: true })).toBeVisible();
  await expect(health!.locator('summary').filter({ hasText: /^Link to Tally$/ })).toBeVisible();
  await expect(health!.locator('summary').filter({ hasText: /^Item areas$/ })).toBeVisible();
  await openAccounts(page, management);
  await expect(page.locator('summary').filter({ hasText: /^Data checks/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Data and speed', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Go-live', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Link to Tally', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Item areas', exact: true })).toHaveCount(0);
});

test('Sales: the Filter sheet has no Owner or Territory', async ({ page }) => {
  await openAccounts(page, sales);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Refine accounts' });
  await expect(sheet.getByLabel('Tier', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Owner', { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel('Territory', { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel('Not yet buying')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
});

test('Operations: the lab page has no Wallet tab and shows no money', async ({ page }) => {
  await openAccounts(page, operations);
  await rowButton(page, 'Lab 01').click();
  await expect(lab(page).getByRole('tab')).toHaveText(['Overview', 'People', 'Visits']);
  await expect(lab(page).getByRole('tab', { name: 'Wallet', exact: true })).toHaveCount(0);
  await expect(lab(page).getByRole('tab', { name: 'Instruments', exact: true })).toHaveCount(0);
  await expect(page.locator('section[aria-label="Accounts"]')).not.toContainText('₹');
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to accounts', exact: true }).click();
  await page.getByRole('button', { name: 'More account views', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toHaveCount(0);
});
