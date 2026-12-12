import { expect, type Page } from '@playwright/test';
import { openGrowthArea } from './growth-helpers';

// Growth fixture copied from growth-page.spec.ts: the moved management tools only need a valid page around them.
const growthSample = () => ({
  companyCount: 1, window: { from: '2025-11-01', to: '2026-11-01', h1From: '2025-11-01', h2From: '2026-05-01' },
  confirmed: true, confirmedReason: null,
  scorecard: { regularLabs: 20, regularPct: 40, top10Pct: 35 },
  months: Array.from({ length: 12 }, (_, i) => ({ month: new Date(Date.UTC(2025, 10 + i, 1)).toISOString().slice(0, 7), labsBuying: 68, firstTime: 3, skippedRegulars: 12, salesPaise: 150000000, purchasesRegularPaise: 100000000, purchasesLargePaise: 20000000, largePurchaseInvoices: 1 })),
  tree: { revenuePaise: 1818000000, repeatPaise: 1367000000, bulkPaise: 451000000, bulkInvoices: 10, labsBuying: 164, buyingMonths: 760, perBuyingMonthPaise: 1799200 },
  halves: [
    { half: 'H1', revenuePaise: 715000000, repeatPaise: 579000000, bulkPaise: 136000000, bulkInvoices: 4, labsBuying: 121, buyingMonths: 374, perBuyingMonthPaise: 1548400 },
    { half: 'H2', revenuePaise: 1103000000, repeatPaise: 788000000, bulkPaise: 315000000, bulkInvoices: 6, labsBuying: 130, buyingMonths: 386, perBuyingMonthPaise: 2042200 },
  ],
  bridge: { h1Paise: 715000000, h2Paise: 1103000000, new: { labs: 43, paise: 179000000 }, stopped: { labs: 34, paise: 174000000 }, stoppedRegular: { labs: 4, paise: 21000000 }, grew: { labs: 41, paise: 483000000 }, fell: { labs: 46, paise: 100000000 }, same: { labs: 0, paise: 0 }, other: { labs: 0, paise: 0 } },
  health: { gp: { costedPct: 2, computedAt: null }, history: { firstSaleOn: '2025-10-01', monthsImported: 13 }, itemGroups: { unmappedPct: 21 }, reasons: { visitReasons180: 0, constraints: 0, openActions: 0, visits180: 4 }, catalog: { observedAt: '2026-11-09T00:00:00Z', groups: 30 } },
  gp: { method: 'average_purchase_cost_to_date', window: { salesPaise: 10000000, knownSalesPaise: 8500000, costPaise: 6000000, gpPaise: 2500000, gpPct: 29.4, coveragePct: 85, unreliableLines: 1 }, halves: [{ half: 'H1', salesPaise: 5000000, knownSalesPaise: 4000000, costPaise: 3000000, gpPaise: 1000000, gpPct: 25, coveragePct: 80 }, { half: 'H2', salesPaise: 5000000, knownSalesPaise: 4500000, costPaise: 3000000, gpPaise: 1500000, gpPct: 33, coveragePct: 90 }], repeat: { salesPaise: 8000000, knownSalesPaise: 7000000, costPaise: 5000000, gpPaise: 2000000, gpPct: 25, coveragePct: 87.5 }, bulk: { salesPaise: 2000000, knownSalesPaise: 1500000, costPaise: 1000000, gpPaise: 500000, gpPct: 25, coveragePct: 75 }, months: Array.from({ length: 12 }, (_, i) => ({ month: new Date(Date.UTC(2025, 10 + i, 1)).toISOString().slice(0, 7), salesPaise: 1000000, knownSalesPaise: 850000, gpPaise: 250000 })) },
});

/** Opens the Growth page in the test harness as management and expands Data health, where the moved tools live. */
/** Expands Data health when it is collapsed (for example after a reload). */
export async function expandDataHealth(page: Page) {
  const health = page.locator('#data-health');
  await expect(health).toBeVisible();
  if (!await health.locator('details').first().evaluate(element => (element as HTMLDetailsElement).open)) await health.locator('summary').first().click();
  return health;
}

/** Mocks the Growth page reads for a management user, without navigating. */
export async function mockGrowth(page: Page, options: { growthStatus?: number } = {}) {
  await page.route('**/api/me', route => route.fulfill({ json: { roles: ['management'] } }));
  await page.route('**/api/growth', route => route.fulfill(options.growthStatus && options.growthStatus !== 200 ? { status: options.growthStatus, json: { error: 'Restricted' } } : { json: growthSample() }));
  await page.route('**/api/growth/inbox**', route => route.fulfill({ json: { runMonth: '2026-11', salesTo: '2026-10-31', confirmed: true, confirmedReason: null, counts: { all: 0, R1: 0, R2: 0, R3: 0, R4: 0, R5: 0, toReview: 0, inProgress: 0, done: 0 }, stakeToReviewPaise: 0, filter: 'all', page: 1, pageSize: 10, total: 0, viewerEmail: 'manager@example.test', owners: [], rows: [] } }));
}

export async function openDataHealth(page: Page, options: { growthStatus?: number } = {}) {
  await mockGrowth(page, options);
  await page.goto('/?view=growth');
  if (options.growthStatus && options.growthStatus !== 200) return null;
  await openGrowthArea(page, 'health');
  return expandDataHealth(page);
}
