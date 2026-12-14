import { expect, test } from '@playwright/test';

const targets = [
  { id: 'lab-a-coag', name: 'Coag analyser · Test Lab A', customerName: 'Test Lab A', companyId: 'company', customerId: 'customer-a', customerSourceId: 'customer-a-guid', siteId: 'site', modelId: 'model', kind: 'placement', installationId: null,
    effectiveFrom: '2026-07-23', salesFrom: '2026-07-23', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '12500000', instrumentBillingPaise: '0', netInvestmentPaise: '12500000', revenuePaise: '10000', knownGpPaise: '6000', missingCostLines: 1, attributedLines: 2, recoveryPaise: '2500000', outstandingPaise: '10000000', health: 'data_incomplete', forecastMonths: null, expectation: null,
    reagentLifetime: { salesPaise: '0', knownGpPaise: '0', lines: 0, missingCostLines: 0 } },
  { id: 'lab-a-haem', name: 'Haematology analyser · Test Lab A', customerName: 'Test Lab A', companyId: 'company', customerId: 'customer-a', customerSourceId: 'customer-a-guid', siteId: 'site', modelId: 'model', kind: 'placement', installationId: null,
    effectiveFrom: '2026-07-24', salesFrom: '2026-07-24', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '23456789', instrumentBillingPaise: '0', netInvestmentPaise: '23456789', revenuePaise: '10000', knownGpPaise: '6000', missingCostLines: 1, attributedLines: 2, recoveryPaise: '4000000', outstandingPaise: '19456789', health: 'data_incomplete', forecastMonths: null, expectation: null,
    reagentLifetime: { salesPaise: '20000', knownGpPaise: '12000', lines: 3, missingCostLines: 1 } },
  { id: 'lab-a-bio', name: 'Biochemistry analyser · Test Lab A', customerName: 'Test Lab A', companyId: 'company', customerId: 'customer-a', customerSourceId: 'customer-a-guid', siteId: 'site', modelId: 'model', kind: 'placement', installationId: null,
    effectiveFrom: '2026-07-25', salesFrom: '2026-07-25', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '34567890', instrumentBillingPaise: '0', netInvestmentPaise: '34567890', revenuePaise: '10000', knownGpPaise: '6000', missingCostLines: 1, attributedLines: 2, recoveryPaise: '6000000', outstandingPaise: '28567890', health: 'data_incomplete', forecastMonths: null, expectation: null,
    reagentLifetime: { salesPaise: '20000', knownGpPaise: '12000', lines: 3, missingCostLines: 1 } },
  { id: 'lab-b-single', name: 'Single analyser · Test Lab B', customerName: 'Test Lab B', companyId: 'company', customerId: 'customer-b', customerSourceId: 'customer-b-guid', siteId: 'site', modelId: 'model', kind: 'placement', installationId: null,
    effectiveFrom: '2026-07-26', salesFrom: '2026-07-26', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '9000000', instrumentBillingPaise: '0', netInvestmentPaise: '9000000', revenuePaise: '10000', knownGpPaise: '6000', missingCostLines: 1, attributedLines: 2, recoveryPaise: '1000000', outstandingPaise: '8000000', health: 'data_incomplete', forecastMonths: null, expectation: null,
    reagentLifetime: { salesPaise: '10000', knownGpPaise: '6000', lines: 1, missingCostLines: 0 } },
];
const summary = { actorEmail: 'manager@test.local', readView: 'summary', todoCount: 2, targets, mappings: [], exceptions: [], leakage: [], cases: [], sourceLines: [], attributionLines: [], installations: [], customers: [], canManage: true, canApprove: true, canAct: true, generation: 'run-1', lastRebuiltAt: null, sourceImportedAt: null, sourceLineCount: 840, unattributedPaise: '0', businessDate: '2026-10-13', reportingFrom: '2026-09-01', reportingTo: '2026-10-01', policy: { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48, forecastWindowMonths: 3, watchRevenuePercent: 80, criticalRevenuePercent: 50 } };
const detail = { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) };

test('shows one lab total for a customer with multiple approved instruments', async ({ page }) => {
  await page.route('**/api/instrument-economics', route => route.fulfill({ json: route.request().headers()['x-stockflow-economics-view'] === 'detail_slim' ? detail : summary }));
  await page.goto('/?view=instrument-economics');

  await page.getByText(/^Lab totals ·/).click();
  const total = page.getByRole('article', { name: 'Lab total' });
  await expect(total).toHaveCount(1);
  await expect(total).toContainText('Test Lab A · lab total');
  await expect(total).toContainText('3 instruments');
  const invested = `₹7,05,246.79`;
  await expect(total).toContainText(invested);
  await expect(total).toContainText('No reagent sales linked yet');
  for (const name of ['Coag analyser', 'Haematology analyser', 'Biochemistry analyser']) await expect(total).toContainText(name);
  await expect(total).not.toContainText(' · Test Lab A');
  await expect(total).not.toContainText('Test Lab B');
});

test('portfolio search hides the lab total when its members do not match', async ({ page }) => {
  await page.route('**/api/instrument-economics', route => route.fulfill({ json: route.request().headers()['x-stockflow-economics-view'] === 'detail_slim' ? detail : summary }));
  await page.goto('/?view=instrument-economics');
  await page.getByText(/^Lab totals ·/).click();
  await expect(page.getByRole('article', { name: 'Lab total' })).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search instruments' }).fill('Test Lab B');
  await expect(page.getByRole('article', { name: 'Lab total' })).toHaveCount(0);
});

test('lab total has no horizontal overflow', async ({ page }) => {
  await page.route('**/api/instrument-economics', route => route.fulfill({ json: route.request().headers()['x-stockflow-economics-view'] === 'detail_slim' ? detail : summary }));
  await page.goto('/?view=instrument-economics');
  await page.getByText(/^Lab totals ·/).click();
  const total = page.getByRole('article', { name: 'Lab total' });
  await expect(total).toHaveCount(1);
  const { scrollWidth, clientWidth } = await total.evaluate(element => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
});

for (const width of [360, 412, 1280]) {
  test(`calm recovery list preserves balances, trend and actions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const surplus = { ...targets[0], name: 'Coag analyser · Test Lab A', capitalPaise: '100000', netInvestmentPaise: '100000', recoveryPaise: '150000', outstandingPaise: '0', monthlyGp: [{ month: '2026-08', gpPaise: '1000', complete: true }, { month: '2026-09', gpPaise: '2000', complete: false }], provisionalPaybackMonths: 3 };
    const owing = { ...targets[1], name: 'Haematology analyser · Test Lab A', capitalPaise: '200000', netInvestmentPaise: '200000', recoveryPaise: '50000', outstandingPaise: '150000', missingCostLines: 0, health: 'healthy', forecastMonths: 2.1 };
    const proposal = { ...owing, id: 'pending', name: 'Pending analyser', approval: 'proposed', health: 'proposed', outstandingPaise: '1', forecastMonths: null };
    const data = { ...summary, targets: [surplus, owing, proposal] };
    await page.route('**/api/instrument-economics', route => route.fulfill({ json: route.request().headers()['x-stockflow-economics-view'] === 'detail_slim' ? { ...data, readView: 'detail', targets: [], targetExtras: data.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } : data }));
    await page.goto('/?view=instrument-economics');
    // Use its aria-label directly: dl has no implicit ARIA role across browsers.
    const tiles = page.locator('dl[aria-label="Portfolio totals"]');
    for (const [label, value] of [['Invested', '₹3,000*'], ['Recovered', '₹2,000*'], ['Still to recover', '₹1,000*'], ['Surplus', '₹0']]) {
      await expect(tiles.locator('div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd')).toHaveText(value);
    }
    const rows = page.locator('[data-instrument-row]');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute('data-instrument-row', 'pending');
    await expect(rows.nth(1)).toHaveAttribute('data-instrument-row', owing.id);
    await expect(rows.nth(2)).toHaveAttribute('data-instrument-row', surplus.id);
    const surplusRow = rows.nth(2);
    await expect(surplusRow).toContainText('Paid back*');
    await expect(surplusRow).toContainText('Surplus ₹500*');
    await expect(surplusRow.getByRole('button').first()).toHaveText('Test Lab ACoag analyser');
    await expect(surplusRow.getByRole('figure')).toHaveAttribute('aria-label', '2026-08: ₹10; 2026-09: ₹20 (incomplete)');
    await expect(surplusRow.getByRole('figure').locator('span').last()).toHaveClass(/bg-sf-success.*opacity-50/);
    await expect(rows.nth(1)).toContainText('Jan 2027');
    await expect(rows.nth(1)).toContainText('3 months');
    await expect(rows.nth(0).getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();
    await expect(surplusRow.getByRole('progressbar')).toHaveAttribute('value', '100');
    await surplusRow.getByRole('button').first().click();
    const panel = page.getByRole('region', { name: 'Selected target details', exact: true });
    await expect(panel).toContainText('1 sale needs a purchase cost');
    await expect(panel.getByRole('button', { name: 'Add reagents', exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'More', exact: true }).click();
    await expect(panel.getByRole('region', { name: 'Instrument commands', exact: true })).toBeVisible();
    for (const button of await panel.locator(':scope > div').first().getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.locator('[data-economics-workspace]').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByText(/^Lab totals ·/).click();
    const lab = page.getByRole('article', { name: 'Lab total' });
    await expect(lab.getByText('Still to recover', { exact: true }).locator('..')).toContainText('₹1,000.00');
    await expect(lab).not.toContainText('Surplus');
  });
}

 test('one lab surplus cannot reduce another lab debt', async ({ page }) => {
  const surplus = { ...targets[0], capitalPaise: '100000', netInvestmentPaise: '100000', recoveryPaise: '150000', outstandingPaise: '0' };
  const owing = { ...targets[3], capitalPaise: '200000', netInvestmentPaise: '200000', recoveryPaise: '50000', outstandingPaise: '150000' };
  const data = { ...summary, targets: [surplus, owing] };
  await page.route('**/api/instrument-economics', route => route.fulfill({ json: route.request().headers()['x-stockflow-economics-view'] === 'detail_slim' ? { ...data, readView: 'detail', targets: [], targetExtras: data.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } : data }));
  await page.goto('/?view=instrument-economics');
  const tiles = page.locator('dl[aria-label="Portfolio totals"]');
  for (const [label, value] of [['Invested', '₹3,000*'], ['Recovered', '₹1,500*'], ['Still to recover', '₹1,500*'], ['Surplus', '₹500 · to confirm*']]) {
    await expect(tiles.locator('div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd')).toHaveText(value);
  }
  const owingRow = page.locator('[data-instrument-row="lab-b-single"]');
  await expect(owingRow).toContainText('₹1,500*');
  await expect(owingRow).not.toContainText('Covered by lab surplus');
});
