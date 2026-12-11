import { expect, test } from '@playwright/test';
import { openDataHealth } from './data-health-helpers';
const valid = {
 weeks: ['2026-11-23','2026-11-16','2026-11-09','2026-11-02','2026-10-26'].map(weekStart => ({ weekStart, ordersEntered: 2, ordersLinkedToTally: 1, tallySaleInvoices: 0, visitsLogged: 3, activePeople: 1 })),
 people: [{ email: 'staff@example.test', roles: ['management'], actionsThisWeek: 4, ordersThisWeek: 2, visitsThisWeek: 3, lastActionAt: null }],
 membersByRole: { sales: 0, operations: 0, warehouse: 0, accounts: 0, billing: 0, management: 1, administrator: 0, viewer: 0 },
 generatedAt: '2026-11-26T00:00:00Z',
};
const usage = {
 days: 14,
 screens: [{ role: 'management', screen: 'accounts', opens: 3, people: 1 }],
 people: [{ email: 'manager@example.test', sessions: 2, screenOpens: 3, topScreens: ['accounts'], lastSeenAt: '2026-12-14T08:35:00Z' }],
 devices: { phone: 1, desktop: 2 },
 failedSearches: [], errors: [], slow: [], feedback: [],
 generatedAt: '2026-12-14T08:35:00Z',
};
let bodies: string[];
test.beforeEach(async ({ page }) => {
 bodies = [];
 await page.route('**/api/accounts**', route => route.fulfill({ json: { accounts: [], page: { page: 1, pageSize: 50, total: 0 }, owners: [], territories: [], canAssign: true, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'admin@example.test', today: '2026-11-26', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' } } }));
 await page.route('**/api/power-map**', route => route.fulfill({ json: { contacts: [], links: [], route: null } }));
 await page.route('**/api/data-checks**', route => route.fulfill({ status: 403, json: {} }));
 await page.route('**/api/data-speed**', route => route.fulfill({ status: 503, json: {} }));
 await page.route('**/api/customer-links**', route => route.fulfill({ json: { companyId: null, sourceVersion: null, rows: [], waiting: true } }));
 await page.route('**/api/go-live', route => route.fulfill({ json: valid }));
 await page.route('**/api/usage/summary', route => route.fulfill({ json: usage }));
 await page.route('**/api/usage', route => {
   if (route.request().method() !== 'POST') return route.continue();
   bodies.push(route.request().postData() ?? '');
   return route.fulfill({ status: 204 });
 });
});

test('Usage in Growth Data health fits a phone', async ({ page }) => {
 await page.setViewportSize({ width: 375, height: 900 });
 await openDataHealth(page);
 const card = page.getByRole('region', { name: 'Go-live', exact: true });
 await card.getByText('Expand', { exact: true }).click();
 await card.getByText('Usage, last 14 days', { exact: true }).click();
 await expect(card.getByRole('heading', { name: 'Screens by role', exact: true })).toBeVisible();
 const feedback = card.locator('section').filter({ has: page.getByRole('heading', { name: 'Feedback', exact: true }) });
 await expect(feedback.getByText('None yet.', { exact: true })).toBeVisible();
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('Staff can send feedback to management', async ({ page }) => {
 await page.setViewportSize({ width: 375, height: 900 });
 await page.goto('/?view=frame&role=operations&roles=operations');
 await page.getByRole('button', { name: 'Something wrong?', exact: true }).click();
 await page.getByRole('textbox', { name: 'What went wrong?', exact: true }).fill('The account search needs a check.');
 await page.getByRole('button', { name: 'Send', exact: true }).click();
 await expect(page.getByText('Thanks — sent to management.', { exact: true })).toBeVisible();
 await expect.poll(() => bodies.some(body => body.includes('"kind":"feedback"')), { timeout: 2000 }).toBe(true);
});

test('Staff keep feedback text when sending fails', async ({ page }) => {
 await page.route('**/api/usage', route => route.request().method() === 'POST' ? route.fulfill({ status: 503 }) : route.continue());
 await page.setViewportSize({ width: 375, height: 900 });
 await page.goto('/?view=frame&role=operations&roles=operations');
 await page.getByRole('button', { name: 'Something wrong?', exact: true }).click();
 const textarea = page.getByRole('textbox', { name: 'What went wrong?', exact: true });
 await textarea.fill('The account search needs a check.');
 await page.getByRole('button', { name: 'Send', exact: true }).click();
 await expect(page.getByRole('alert').filter({ hasText: "Couldn't send" })).toHaveText("Couldn't send. Please try again.");
 await expect(textarea).toHaveValue('The account search needs a check.');
});
