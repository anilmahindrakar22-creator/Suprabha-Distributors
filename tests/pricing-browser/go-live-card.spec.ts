import { expect, test } from '@playwright/test';
import { openDataHealth } from './data-health-helpers';
const valid = {
 weeks: ['2026-11-23','2026-11-16','2026-11-09','2026-11-02','2026-10-26'].map(weekStart => ({ weekStart, ordersEntered: 2, ordersLinkedToTally: 1, tallySaleInvoices: 0, visitsLogged: 3, activePeople: 1 })),
 people: [{ email: 'staff@example.test', roles: ['management'], actionsThisWeek: 4, ordersThisWeek: 2, visitsThisWeek: 3, lastActionAt: null }],
 membersByRole: { sales: 0, operations: 0, warehouse: 0, accounts: 0, billing: 0, management: 1, administrator: 0, viewer: 0 },
 generatedAt: '2026-11-26T00:00:00Z',
};
test.beforeEach(async ({ page }) => {
 await page.route('**/api/accounts**', route => route.fulfill({ json: { accounts: [], page: { page: 1, pageSize: 50, total: 0 }, owners: [], territories: [], canAssign: true, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'admin@example.test', today: '2026-11-26', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' } } }));
 await page.route('**/api/power-map**', route => route.fulfill({ json: { contacts: [], links: [], route: null } }));
 await page.route('**/api/data-checks**', route => route.fulfill({ status: 403, json: {} }));
 await page.route('**/api/data-speed**', route => route.fulfill({ status: 503, json: {} }));
 await page.route('**/api/customer-links**', route => route.fulfill({ json: { companyId: null, sourceVersion: null, rows: [], waiting: true } }));
});
for (const width of [375,1280]) test('Go-live in Growth Data health at ' + width, async ({ page }) => {
 await page.setViewportSize({ width, height: 900 });
 await page.route('**/api/go-live', route => route.fulfill({ json: valid }));
 await openDataHealth(page);
 const card = page.getByRole('region', { name: 'Go-live', exact: true });
 await expect(card).toBeVisible();
 await expect(card.locator('details').first()).not.toHaveAttribute('open', '');
 await card.getByText('Expand', { exact: true }).click();
 await expect(card.getByRole('table')).toBeVisible();
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('Go-live daily activity fits Growth Data health at 375px', async ({ page }) => {
 await page.setViewportSize({ width: 375, height: 900 });
 const daily = {
 days: Array.from({ length: 14 }, (_, index) => ({
 day: `2026-11-${26 - index}`,
 activePeople: 4,
 ordersEntered: 3,
 ordersLinkedToTally: 2,
 visitsLogged: 5,
 })),
 people: [{ email: 'staff@example.test', actionsToday: 3, visitsToday: 2 }],
 labsSized: { total: 12, thisWeek: 3 },
 generatedAt: valid.generatedAt,
 };
 await page.route('**/api/go-live', route => route.fulfill({ json: { ...valid, daily } }));
 await openDataHealth(page);
 const card = page.getByRole('region', { name: 'Go-live', exact: true });
 await expect(card.getByText('today: 4 active, 5 visits', { exact: false })).toBeVisible();
 await card.getByText('Expand', { exact: true }).click();
 await expect(card.getByRole('heading', { name: 'Last 14 days' })).toBeVisible();
 await expect(card.getByRole('columnheader', { name: 'Day', exact: true })).toBeVisible();
 await expect(card.getByText('Labs with a lab size: 12 (3 this week)')).toBeVisible();
 await expect(card.getByText('2 visits today', { exact: false })).toBeVisible();
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
