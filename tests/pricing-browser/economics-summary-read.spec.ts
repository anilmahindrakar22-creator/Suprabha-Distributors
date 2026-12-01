import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/instrument-economics/exceptions**', route => route.fulfill({ json: { rows: [], groups: [], total: 0, limit: Number(new URL(route.request().url()).searchParams.get('limit') ?? 200), offset: 0 } }));
  await page.route('**/api/instrument-economics/cost-review**', route => route.fulfill({ json: { sales: [], salesTotal: 0, purchases: [], purchasesTotal: 0 } }));
  await page.route('**/api/instrument-economics/line-refs**', route => route.fulfill({ json: { rows: [], total: 0, limit: 5000 } }));
});

const target = { id: 'summary-target', name: 'SYS 240', customerName: 'Summary laboratory', companyId: 'company', customerId: 'customer', customerSourceId: 'customer-guid', siteId: 'site', modelId: 'model', kind: 'placement', installationId: null,
  effectiveFrom: '2026-07-23', salesFrom: '2026-07-23', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '62500000', instrumentBillingPaise: '40000000', netInvestmentPaise: '22500000', revenuePaise: '10000', knownGpPaise: '6000', missingCostLines: 1, attributedLines: 2, recoveryPaise: '40006000', outstandingPaise: '22494000', health: 'data_incomplete', forecastMonths: null, expectation: null,
  reagentLifetime: { salesPaise: '25000', knownGpPaise: '15000', lines: 4, missingCostLines: 1 } };
const summary = { actorEmail: 'manager@test.local', readView: 'summary', todoCount: 2, targets: [target], mappings: [], exceptions: [], leakage: [], cases: [], sourceLines: [], attributionLines: [], installations: [], customers: [], canManage: true, canApprove: true, canAct: true, generation: 'run-1', lastRebuiltAt: null, sourceImportedAt: null, sourceLineCount: 840, unattributedPaise: '0', businessDate: '2026-10-13', reportingFrom: '2026-09-01', reportingTo: '2026-10-01', policy: { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48, forecastWindowMonths: 3, watchRevenuePercent: 80, criticalRevenuePercent: 50 } };
const detail = { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) };

test('one instrument starts as a summary; evidence loads only on demand and can close', async ({ page }) => {
  const views: string[] = [];
  await page.route('**/api/instrument-economics', route => {
    const view = route.request().headers()['x-stockflow-economics-view']; views.push(view);
    return route.fulfill({ json: view === 'summary' ? summary : detail });
  });
  await page.goto('/?view=instrument-economics');
  await expect(page.getByRole('button', { name: 'Sales & items', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Reagent GP since 23 Jul 2026', { exact: true }).locator('..')).toContainText('on ₹250.00 sales · 4 invoice lines');
  await expect(page.getByText('on ₹250.00 sales · 4 invoice lines · Partial · 1 without purchase cost', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^To do/ })).toBeVisible();
  await expect.poll(() => views).toEqual(['summary', 'detail_slim']);
  await page.getByRole('button', { name: 'Sales & items', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Instrument items' })).toBeVisible();
  await expect(page.getByText('on ₹250.00 sales · 4 invoice lines · Partial · 1 without purchase cost', { exact: true })).toBeVisible();
  expect(views).toEqual(['summary', 'detail_slim']);
  await page.getByRole('button', { name: 'Hide sales & items', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Instrument items' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sales & items', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Instrument items' })).toBeVisible();
  expect(views).toEqual(['summary', 'detail_slim']);
});

test('all tabs and action forms stay on the lighter detail view', async ({ page }) => {
  const views: string[] = [];
  await page.route('**/api/instrument-economics', route => {
    const view = route.request().headers()['x-stockflow-economics-view']; views.push(view);
    return route.fulfill({ json: view === 'summary' ? summary : detail });
  });
  await page.goto('/?view=instrument-economics');
  await page.getByRole('button', { name: /^To do/ }).click();
  await expect(page.getByRole('button', { name: /^To do/ })).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => views).toEqual(['summary', 'detail_slim']);
  await page.getByRole('button', { name: 'Advanced', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Advanced', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(views).toEqual(['summary', 'detail_slim']);
  await page.getByRole('button', { name: 'All actions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'All actions', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(views).toEqual(['summary', 'detail_slim']);
  await page.getByRole('button', { name: 'Set up', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Set up', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(views).toEqual(['summary', 'detail_slim']);
});

test('failed evidence read retains summary and never opens empty setup; revocation clears finance', async ({ page }) => {
  let status = 502;
  const views: string[] = [];
  await page.route('**/api/instrument-economics', route => {
    const view = route.request().headers()['x-stockflow-economics-view']; views.push(view);
    return view === 'summary' ? route.fulfill({ json: summary }) : route.fulfill({ status, json: { error: status === 403 ? 'Financial access revoked' : 'Evidence unavailable' } });
  });
  await page.goto('/?view=instrument-economics');
  await expect(page.getByRole('button', { name: 'Set up', exact: true })).toBeEnabled();
  await expect.poll(() => views).toHaveLength(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Set up', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Evidence unavailable');
  await expect(page.getByRole('region', { name: 'Economic targets' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up', exact: true })).not.toHaveAttribute('aria-current', 'page');
  status = 403;
  await page.getByRole('button', { name: 'Sales & items', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Financial access revoked');
  await expect(page.getByRole('region', { name: 'Economic targets' })).toHaveCount(0);
});

test('background detail read makes the first click instant', async ({ page }) => {
  const views: string[] = [];
  await page.route('**/api/instrument-economics', async route => {
    const view = route.request().headers()['x-stockflow-economics-view']; views.push(view);
    if (view === 'detail_slim') await new Promise(resolve => setTimeout(resolve, 300));
    await route.fulfill({ json: view === 'summary' ? summary : detail });
  });
  await page.goto('/?view=instrument-economics');
  await expect(page.getByText('Reagent GP since 23 Jul 2026', { exact: true }).locator('..')).toContainText('on ₹250.00 sales · 4 invoice lines');
  await page.getByRole('button', { name: 'Sales & items', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Instrument items' })).toBeVisible();
  expect(views.filter(view => view === 'detail_slim')).toHaveLength(1);
});
