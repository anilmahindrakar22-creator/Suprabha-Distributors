import { expect, test, type Page } from '@playwright/test';
import { orderBootstrap, orderLine, orderSummary, pricingWorkspace } from '../fixtures/api-builders';
import type { Today } from '../../lib/today';
import type { GrowthAccount } from '../../lib/growth-account';

const orderId = '11111111-1111-4111-8111-111111111111';
const customerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const now = '2026-10-30T09:00:00Z';
const fixture = (): Today => ({
  policyVersion: 'today-v1', generatedAt: now, coverageCertified: true,
  unblock: { total: 7, rows: [
    { type: 'approve_price', title: 'Apollo Clinic Lab', subtitle: '2 lines awaiting price approval', valuePaise: 4_800_000, approximate: true, since: now, rankReason: 'value_known', target: { kind: 'order', orderId } },
    { type: 'stock_covers', title: 'Glucose stock arrived', subtitle: '3 waiting orders covered', valuePaise: null, approximate: false, since: now, rankReason: 'value_unknown', target: { kind: 'stock', itemKey: 'GLU' } },
    { type: 'stuck_order', title: 'Care Hospital', subtitle: 'Packed for over 24 hours', valuePaise: 95_000, approximate: false, since: now, rankReason: 'value_known', target: { kind: 'order', orderId } },
  ] },
  grow: { total: 3, rows: [
    { type: 'diagnose', title: 'Diagnose Focus lab', subtitle: 'Focus account needs a diagnosis', valuePaisePerMonth: 6_000_000, valueKind: 'gap', due: null, rankReason: 'value_known', target: { kind: 'lab', customerId } },
    { type: 'deadline', title: 'Plan contract renewal', subtitle: 'Competitor lock-in ends soon', valuePaisePerMonth: null, valueKind: null, due: '2026-11-01', rankReason: 'value_unknown', target: { kind: 'lab', customerId } },
    { type: 'overdue_action', title: 'Follow up visit', subtitle: 'visit · Discuss repeat order', valuePaisePerMonth: 2_500_000, valueKind: 'expected', due: '2026-10-01', rankReason: 'value_known', target: { kind: 'lab', customerId } },
  ] },
});

// Same frame order/summary and My actions mocks as work-notifications.spec.ts.
const recoverFixture = (): Today => ({
  ...fixture(), recover: { certified: true, reason: null },
  grow: { total: 1, rows: [{ type: 'recover', title: 'Care Lab', subtitle: null, baselinePaisePerMonth: 12_000_000, recentPaisePerMonth: 8_500_000, valuePaisePerMonth: 3_500_000, valueKind: 'lost', due: null, rankReason: 'value_known', target: { kind: 'lab', customerId } }] },
});

const longItemName = `Reagent ${'longitemname'.repeat(16)}`;
const growthAccountFixture = (): GrowthAccount => ({
  linked: true, window: { from: '2025-10-01', to: '2026-10-01' },
  months: ['2025-10', '2025-11', '2025-12', ...Array.from({ length: 9 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)],
  monthsPaise: Array(12).fill(0), previousNinetyPaise: 12_000_000, lastNinetyPaise: 8_500_000,
  growing: [], falling: [
    { itemKey: 'GLU', itemName: 'Glucose reagent', previousNinetyPaise: 100_000, lastNinetyPaise: 20_000, lastBoughtOn: '2026-09-12' },
    { itemKey: 'LONG', itemName: longItemName, previousNinetyPaise: 80_000, lastNinetyPaise: 20_000, lastBoughtOn: '2026-08-01' },
    { itemKey: 'CONTROL', itemName: 'Control serum', previousNinetyPaise: 60_000, lastNinetyPaise: 10_000, lastBoughtOn: null },
    { itemKey: 'DIL', itemName: 'Diluent', previousNinetyPaise: 40_000, lastNinetyPaise: 5_000, lastBoughtOn: '2026-07-20' },
    { itemKey: 'WASH', itemName: 'Wash buffer', previousNinetyPaise: 20_000, lastNinetyPaise: 0 },
  ], dataThrough: '2026-10-29',
});

async function mockFrame(page: Page, today: () => Today = fixture, fail: () => boolean = () => false) {
  const order = orderSummary({ id: orderId, orderNumber: 'SF-26-1001', customerName: 'Apollo Clinic Lab', status: 'awaiting_tally_billing', source: 'phone', createdAt: now, updatedAt: now, pricingState: 'approved', lines: [orderLine({ tallyKey: 'GLU', itemName: 'Glucose', quantity: 2, fulfilledQuantity: 2 })] });
  await page.route('**/api/me', route => route.fulfill({ json: { roles: ['administrator'] } }));
  await page.route('**/api/growth/account?**', route => {
    expect(new URL(route.request().url()).searchParams.get('customer')).toBe(customerId);
    return route.fulfill({ json: growthAccountFixture() });
  });
  await page.route('**/api/push-subscription**', route => route.fulfill({ json: { enabled: false, publicKey: '' } }));
  await page.route('**/api/wallet?**', route => route.fulfill({ json: { coverage: { certified: today().coverageCertified ?? true } } }));
  await page.route('**/api/my-actions?**', route => route.fulfill({ json: { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } }));
  await page.route('**/api/orders**', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('summary') === '1') return route.fulfill({ json: { operations: {} } });
    if (url.searchParams.has('eventsFor')) return route.fulfill({ json: { events: [] } });
    if (url.searchParams.has('detailsFor')) return route.fulfill({ json: { exceptions: [], installations: [] } });
    const query = url.searchParams.get('query') || '';
    const orders = query.startsWith('assignee:') ? [] : [order];
    return route.fulfill({ json: orderBootstrap({ actor: { email: 'staff@example.test', role: 'administrator', roles: ['administrator'] }, snapshot: { company: 'T', fetchedAt: now, catalog: [] }, customers: [], operations: {}, orders, pagination: { total: orders.length, page: 1, pageCount: 1, pageSize: 20 } }) });
  });
  await page.route('**/api/pricing?**', route => route.fulfill({ json: pricingWorkspace({ orderId, orderNumber: 'SF-26-1001' }) }));
  await page.route('**/api/today**', route => fail() ? route.fulfill({ status: 503, json: { error: 'Unavailable' } }) : route.fulfill({ json: today() }));
}

async function mockWallet(page: Page) {
  const coverage = { certified: true, windowFrom: '2026-07-01', windowTo: '2026-09-30', windowLabel: 'Jul–Sep 2026', reason: null };
  const policy = { version: 1, walletShareTargetBps: 8000, focusBandBps: 8000, staleAfterMonths: 6, note: 'Policy', enteredBy: 'staff@example.test', enteredAt: now };
  const row = { customerId, name: 'Target lab outside the first page', city: 'Pune', walletPaise: null, salesPaise: null, sharePermille: null, untappedPaise: null, captureGapPaise: null, confidence: null, asOf: null, verified: false, stale: false, belowSales: false, inFocusBand: null };
  await page.route('**/api/accounts**', route => route.fulfill({ json: { accounts: [], page: { page: 1, pageSize: 50, total: 0 }, owners: [], territories: [], canAssign: true, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'staff@example.test', today: '2026-10-30', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' } } }));
  await page.route('**/api/wallet?**', route => route.fulfill({ json: new URL(route.request().url()).searchParams.get('action') === 'get_wallet_account'
    ? { policy, coverage, row, current: null, history: [], divisions: [] }
    : { policy, coverage, view: 'all', page: 1, pageSize: 50, total: 0, rows: [], summary: { focusCount: 0, focusGapPaise: 0, estimatedAccounts: 0, accountsWithSales: 0, unlinkedSalesPaise: 0, unlinkedLedgers: 0 } } }));
  await page.route('**/api/wallet/diagnosis?**', route => route.fulfill({ json: [] }));
  await page.route('**/api/wallet/actions?**', route => route.fulfill({ json: new URL(route.request().url()).searchParams.get('action') === 'get_contract_windows'
    ? { rows: [], total: 0, plannedCount: 0, page: 1, pageSize: 20 }
    : { rows: [], total: 0, overdueCount: 0, page: 1, pageSize: 50 } }));
}

for (const width of [375, 1280]) {
  test.describe(`Today at ${width}px`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width, height: 812 }); });

    test('Recover reviews falling items before saving the exact opportunity and opens Wallet without overflow', async ({ page }) => {
      await mockFrame(page, recoverFixture);
      await mockWallet(page);
      let reads = 0;
      await page.route('**/api/growth/account?**', route => {
        expect(route.request().method()).toBe('GET');
        expect(new URL(route.request().url()).searchParams.get('customer')).toBe(customerId);
        reads++;
        return route.fulfill({ json: growthAccountFixture() });
      });
      const posts: unknown[] = [];
      await page.route('**/api/wallet/diagnosis', route => {
        expect(route.request().method()).toBe('POST');
        posts.push(route.request().postDataJSON());
        return route.fulfill({ status: 200, json: {} });
      });
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Recover · Care Lab', exact: true }) });
      await expect(card).toBeVisible();
      await expect(card.getByText('₹1.2L → ₹85k a month', { exact: true })).toBeVisible();
      await expect(card.getByText('₹35k/mo less', { exact: true })).toBeVisible();
      await expect(card.getByText('₹1.2L → ₹85k a month')).toHaveAttribute('title', '₹1.2L → ₹85k a month');
      await expect(page.getByText('Recover signals need 9 certified months', { exact: true })).toHaveCount(0);
      await expect(card.getByText('Falling items · last 90 days vs the 90 before', { exact: true })).toBeVisible();
      await expect(card.getByText('Glucose reagent · ₹1k → ₹200', { exact: true })).toBeVisible();
      await expect(card.getByText(`${longItemName} · ₹800 → ₹200`, { exact: true })).toBeVisible();
      await expect(card.getByText('Control serum · ₹600 → ₹100', { exact: true })).toBeVisible();
      await expect(card.getByText('Diluent · ₹400 → ₹50', { exact: true })).toHaveCount(0);
      await expect(card.getByText('Wash buffer · ₹200 → ₹0', { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('article')].every(card => card.scrollWidth <= card.clientWidth))).toBe(true);
      const open = card.getByRole('button', { name: /^(Open Recover|Hide items)$/ });
      await expect(open).toHaveText('Open Recover');
      await expect(open).toHaveAttribute('aria-expanded', 'false');
      expect(posts).toHaveLength(0);
      await open.click();
      await expect(open).toHaveAttribute('aria-expanded', 'true');
      await expect(open).toHaveText('Hide items');
      await expect(card.getByText('Card figures: all sales a month, usual vs recent full months. Below: consumables only, 90-day totals.', { exact: true })).toBeVisible();
      await expect(card.getByText('Falling items · last 90 days vs the 90 before', { exact: true })).toBeHidden();
      const review = card.getByRole('region', { name: 'Recover review for Care Lab', exact: true });
      await expect(review).toBeVisible();
      await expect(review.getByRole('listitem')).toHaveCount(5);
      await expect(review.getByText('last bought 12 Sept 2026', { exact: true })).toBeVisible();
      await expect(review.getByText('last bought 1 Aug 2026', { exact: true })).toBeVisible();
      await expect(review.getByText('Diluent · ₹400 → ₹50', { exact: true })).toBeVisible();
      await expect(review.getByText('last bought 20 Jul 2026', { exact: true })).toBeVisible();
      await expect(review.getByText('Wash buffer · ₹200 → ₹0', { exact: true })).toBeVisible();
      await expect(review.getByText(/^last bought /)).toHaveCount(3);
      await expect(review.getByText('Last 90 days ₹85k · previous 90 days ₹1.2L', { exact: true })).toBeVisible();
      await expect(review.getByText('Consumables only · data through 29 Oct 2026', { exact: true })).toBeVisible();
      for (const button of await review.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('article')].every(card => card.scrollWidth <= card.clientWidth))).toBe(true);
      await review.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(open).toHaveAttribute('aria-expanded', 'false');
      await expect(open).toHaveText('Open Recover');
      await expect(review).toHaveCount(0);
      await open.click();
      await expect(review).toBeVisible();
      await card.getByRole('button', { name: 'Hide items', exact: true }).click();
      await expect(review).toHaveCount(0);
      await expect(open).toHaveAttribute('aria-expanded', 'false');
      await expect(open).toHaveText('Open Recover');
      await expect(card.getByText('Falling items · last 90 days vs the 90 before', { exact: true })).toBeVisible();
      await open.click();
      await expect(review).toBeVisible();
      expect(reads).toBe(1);
      expect(posts).toHaveLength(0);
      await review.getByRole('button', { name: 'Start follow-up', exact: true }).click();
      await expect(card.getByText('Recover opened. Follow it up in Wallet.', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: 'Start follow-up', exact: true })).toHaveCount(0);
      await expect(review.getByRole('button', { name: 'Open in Wallet', exact: true })).toBeVisible();
      expect(posts).toEqual([{ action: 'open_opportunity', payload: { requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i), customerId, kind: 'recover', divisionCode: null, origin: 'defend_signal', reason: 'Sales down from ₹1.2L to ₹85k a month (recover-v1)' } }]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await review.getByRole('button', { name: 'Open in Wallet', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
      await expect(page.getByRole('dialog', { name: 'Target lab outside the first page' })).toBeVisible();
      expect(posts).toHaveLength(1);
    });

    test('Recover stays quiet while loading and explains an empty item list', async ({ page }) => {
      await mockFrame(page, recoverFixture);
      let release: () => void = () => undefined;
      const pending = new Promise<void>(resolve => { release = resolve; });
      let reads = 0;
      await page.route('**/api/growth/account?**', async route => {
        reads++;
        await pending;
        await route.fulfill({ json: { ...growthAccountFixture(), falling: [] } });
      });
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Recover · Care Lab', exact: true }) });
      await expect.poll(() => reads).toBe(1);
      await expect(card.getByText('Falling items · last 90 days vs the 90 before', { exact: true })).toHaveCount(0);
      await expect(card.getByText('Items could not be loaded.', { exact: true })).toHaveCount(0);
      await expect(card.getByText('No falling items in the last 90 days.', { exact: true })).toHaveCount(0);
      await card.getByRole('button', { name: 'Open Recover', exact: true }).click();
      await expect(card.getByRole('button', { name: 'Start follow-up', exact: true })).toBeDisabled();
      release();
      await expect(card.getByRole('region', { name: 'Recover review for Care Lab', exact: true }).getByText('No falling items in the last 90 days.', { exact: true })).toBeVisible();
      await expect(card.getByText('Falling items · last 90 days vs the 90 before', { exact: true })).toBeHidden();
      await expect(card.getByRole('button', { name: 'Start follow-up', exact: true })).toBeEnabled();
      expect(reads).toBe(1);
    });

    test('Recover explains an item load failure and can open Wallet without saving', async ({ page }) => {
      await mockFrame(page, recoverFixture);
      await mockWallet(page);
      let posts = 0;
      await page.route('**/api/growth/account?**', route => route.fulfill({ status: 503, json: {} }));
      await page.route('**/api/wallet/diagnosis', route => { posts++; return route.fulfill({ json: {} }); });
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Recover · Care Lab', exact: true }) });
      await expect(card.getByText('Items could not be loaded.', { exact: true })).toBeVisible();
      await card.getByRole('button', { name: 'Open Recover', exact: true }).click();
      await expect(card.getByText('Items could not be loaded.', { exact: true })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Start follow-up', exact: true })).toBeDisabled();
      await card.getByRole('button', { name: 'Open in Wallet', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
      await expect(page.getByRole('dialog', { name: 'Target lab outside the first page' })).toBeVisible();
      expect(posts).toBe(0);
    });

    test('Recover retries a 503 with the same requestId and blocks concurrent clicks', async ({ page }) => {
      await mockFrame(page, recoverFixture);
      const posts: Array<{ payload: { requestId: string } }> = [];
      let release: () => void = () => undefined;
      const firstResponse = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/wallet/diagnosis', async route => {
        posts.push(route.request().postDataJSON());
        if (posts.length === 1) { await firstResponse; await route.fulfill({ status: 503, json: {} }); }
        else await route.fulfill({ status: 200, json: {} });
      });
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await page.getByRole('button', { name: 'Open Recover', exact: true }).click();
      const button = page.getByRole('button', { name: 'Start follow-up', exact: true });
      await button.click();
      await expect(button).toBeDisabled();
      await button.evaluate(element => { (element as HTMLButtonElement).click(); });
      await expect.poll(() => posts.length).toBe(1);
      release();
      await expect(page.getByText('Could not open. Try again.', { exact: true })).toBeVisible();
      await expect(button).toBeEnabled();
      await button.click();
      await expect(page.getByText('Recover opened. Follow it up in Wallet.', { exact: true })).toBeVisible();
      expect(posts).toHaveLength(2);
      expect(posts[1]).toEqual(posts[0]);
    });

    for (const [status, message] of [[409, 'This lab already has an open opportunity in Wallet.'], [403, 'Not allowed.'], [400, 'No longer a Recover signal.']] as const) {
      test(`Recover removes Start follow-up after ${status} and keeps Wallet available`, async ({ page }) => {
        await mockFrame(page, recoverFixture);
        await page.route('**/api/wallet/diagnosis', route => route.fulfill({ status, json: {} }));
        await page.goto('/?view=frame&role=administrator&roles=administrator');
        await page.getByRole('button', { name: 'Open Recover', exact: true }).click();
        await page.getByRole('button', { name: 'Start follow-up', exact: true }).click();
        await expect(page.getByText(message, { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Start follow-up', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Open in Wallet', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Close', exact: true }).click();
        await page.getByRole('button', { name: 'Open Recover', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Start follow-up', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Open in Wallet', exact: true })).toBeVisible();
      });
    }

    test('uncertified Recover explains the nine month requirement at the bottom of Grow', async ({ page }) => {
      await mockFrame(page, () => ({ ...fixture(), recover: { certified: false, reason: 'missing_certified_months' } }));
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      const grow = page.getByRole('region', { name: 'Grow', exact: true });
      await expect(grow.getByText('Recover signals need 9 certified months', { exact: true })).toBeVisible();
      await expect(grow.locator(':scope > :last-child')).toHaveText('Recover signals need 9 certified months');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });

    test('administrator lands on Today with two lanes, approximate and unknown values, and no overflow', async ({ page }) => {
      await mockFrame(page);
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
      const unblock = page.getByRole('region', { name: 'Unblock today' });
      const grow = page.getByRole('region', { name: 'Grow', exact: true });
      await expect(unblock.getByRole('heading', { name: 'Unblock today · 7', exact: true })).toBeVisible();
      await expect(grow.getByRole('heading', { name: 'Grow · 3', exact: true })).toBeVisible();
      await expect(unblock.getByText('≈ ₹48k', { exact: true })).toBeVisible();
      await expect(unblock.getByText('₹ ?', { exact: true })).toBeVisible();
      await expect(grow.getByText('₹60k/mo gap', { exact: true })).toBeVisible();
      await expect(grow.getByText('₹25k/mo expected', { exact: true })).toBeVisible();
      await expect(grow.getByText('₹ ?', { exact: true })).toBeVisible();
      const a = await unblock.boundingBox(), b = await grow.boundingBox();
      expect(a).not.toBeNull(); expect(b).not.toBeNull();
      if (width < 1024) expect(b!.y).toBeGreaterThan(a!.y);
      else expect(b!.x).toBeGreaterThan(a!.x);
      for (const button of await unblock.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const cards = unblock.getByRole('article').or(grow.getByRole('article'));
      await expect(cards).toHaveCount(6);
      await expect(cards.locator('.bg-sf-ink')).toHaveCount(0);
      for (const button of await cards.getByRole('button').all()) {
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(72);
        await expect(button).toHaveClass(/\bborder-sf-line\b/);
        await expect(button).toHaveClass(/\btext-sf-ink\b/);
      }
      if (width === 375) {
        const visibleCards = await cards.evaluateAll(elements => elements.filter(element => {
          const top = element.getBoundingClientRect().top;
          return top >= 0 && top < 812;
        }).length);
        expect(visibleCards).toBeGreaterThanOrEqual(5);
        for (const card of await cards.all()) expect((await card.boundingBox())!.height).toBeLessThanOrEqual(88);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('article')].every(card => card.scrollWidth <= card.clientWidth))).toBe(true);
    });

    for (const total of [0, 3, 7]) {
      test(`each lane has one See all link only with overflow (total ${total})`, async ({ page }) => {
        await mockFrame(page, () => {
          const data = fixture();
          return { ...data, unblock: { total, rows: total === 0 ? [] : data.unblock.rows }, grow: { total, rows: total === 0 ? [] : data.grow.rows } };
        });
        await page.goto('/?view=frame&role=administrator&roles=administrator');
        const unblock = page.getByRole('region', { name: 'Unblock today' });
        const grow = page.getByRole('region', { name: 'Grow', exact: true });
        await expect(unblock).toBeVisible();
        await expect(grow).toBeVisible();
        await expect(unblock.getByRole('button', { name: /^See all/ })).toHaveCount(total > 3 ? 1 : 0);
        await expect(grow.getByRole('button', { name: /^See all/ })).toHaveCount(total > 3 ? 1 : 0);
        if (total > 3) {
          await expect(unblock.getByRole('button', { name: 'See all in Orders', exact: true })).toBeVisible();
          await expect(grow.getByRole('button', { name: 'See all in Wallet', exact: true })).toBeVisible();
        }
      });
    }

    test('Unblock See all opens the Orders attention filter', async ({ page }) => {
      await mockFrame(page);
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await page.getByRole('button', { name: 'See all in Orders', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Orders needing attention', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /^orders/i })).toHaveAttribute('aria-pressed', 'true');
    });

    test('sales does not see Today', async ({ page }) => {
      await mockFrame(page);
      await page.goto('/?view=frame&role=sales&roles=sales');
      // Staff without Today land on Orders (owner, 11 Dec 2026).
      await expect(page.locator('[data-surface="orders"]')).toBeVisible();
      const more = page.getByRole('button', { name: 'More', exact: true });
      if (await more.isVisible()) await more.click();
      await expect(page.getByRole('button', { name: 'today', exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Today', exact: true })).toHaveCount(0);
    });

    test('an order button opens that exact order through the frame', async ({ page }) => {
      await mockFrame(page);
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await page.getByRole('region', { name: 'Unblock today' }).getByRole('button', { name: 'Approve', exact: true }).click();
      if (width < 1024) await expect(page.getByRole('dialog', { name: 'Order SF-26-1001' })).toBeVisible();
      else await expect(page.getByLabel('Selected order workspace')).toContainText('SF-26-1001');
      await expect(page.getByRole('button', { name: /^orders/i })).toHaveAttribute('aria-pressed', 'true');
    });

    test('empty lanes explain that there are no decisions', async ({ page }) => {
      await mockFrame(page, () => ({ ...fixture(), coverageCertified: undefined, unblock: { total: 0, rows: [] }, grow: { total: 0, rows: [] } }));
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await expect(page.getByText('Nothing to unblock', { exact: true })).toBeVisible();
      await expect(page.getByText('No growth decisions yet', { exact: true })).toBeVisible();
    });

    test('a lab button opens its Wallet sheet even outside the current page', async ({ page }) => {
      await mockFrame(page);
      await mockWallet(page);
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await page.getByRole('button', { name: 'Start', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
      await expect(page.getByRole('dialog', { name: 'Target lab outside the first page' })).toBeVisible();
    });

    test('Grow See all opens Wallet Actions due', async ({ page }) => {
      await mockFrame(page, () => { const data = fixture(); return { ...data, grow: { ...data.grow, total: 7 } }; });
      await mockWallet(page);
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await page.getByRole('button', { name: 'See all in Wallet', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Actions due', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText('No actions due.', { exact: true })).toBeVisible();
    });

    test('uncertified Grow explains the missing wallet and Tally coverage', async ({ page }) => {
      await mockFrame(page, () => ({ ...fixture(), coverageCertified: false, grow: { total: 0, rows: [] } }));
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await expect(page.getByText('Growth decisions need wallet estimates and certified Tally sales', { exact: true })).toBeVisible();
      await expect(page.getByText('No growth decisions yet', { exact: true })).toHaveCount(0);
    });

    test('a load failure shows one line and Retry recovers', async ({ page }) => {
      let failing = true;
      await mockFrame(page, fixture, () => failing);
      await page.goto('/?view=frame&role=administrator&roles=administrator');
      await expect(page.getByRole('alert')).toContainText('Today could not load');
      await expect(page.getByRole('region', { name: 'Unblock today' })).toHaveCount(0);
      failing = false;
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Unblock today' })).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  });
}
