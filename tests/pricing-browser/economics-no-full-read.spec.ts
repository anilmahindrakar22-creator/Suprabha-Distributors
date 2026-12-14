import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/instrument-economics/cost-review**', route => route.fulfill({ json: { sales: [], salesTotal: 0, purchases: [], purchasesTotal: 0 } }));
  await page.route('**/api/instrument-economics/line-refs**', route => route.fulfill({ json: { rows: [], total: 0, limit: 5000 } }));
});

const target = { id: 'summary-target', name: 'SYS 240', customerName: 'Summary laboratory', companyId: 'company', customerId: 'customer', customerSourceId: 'customer-guid', siteId: 'site', modelId: 'model', kind: 'placement', installationId: null,
  effectiveFrom: '2026-07-23', salesFrom: '2026-07-23', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '62500000', instrumentBillingPaise: '40000000', netInvestmentPaise: '22500000', revenuePaise: '10000', knownGpPaise: '6000', missingCostLines: 1, attributedLines: 2, recoveryPaise: '40006000', outstandingPaise: '22494000', health: 'data_incomplete', forecastMonths: null, expectation: null,
  reagentLifetime: { salesPaise: '20000', knownGpPaise: '12000', lines: 3, missingCostLines: 1 } };
const summary = { actorEmail: 'manager@test.local', readView: 'summary', todoCount: 2, targets: [target], mappings: [], exceptions: [], leakage: [], cases: [], sourceLines: [], attributionLines: [], installations: [], customers: [], canManage: true, canApprove: true, canAct: true, generation: 'run-1', lastRebuiltAt: null, sourceImportedAt: null, sourceLineCount: 840, unattributedPaise: '0', businessDate: '2026-10-13', reportingFrom: '2026-09-01', reportingTo: '2026-10-01', policy: { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48, forecastWindowMonths: 3, watchRevenuePercent: 80, criticalRevenuePercent: 50 } };

const lines = Array.from({ length: 51 }, (_, index) => ({
  id: `source-${index}`, companyId: 'company', voucherId: `voucher-${index}`, revision: '1', lineKey: '1', date: '2026-10-10',
  kind: 'sale', customerSourceId: 'customer-guid', productId: `product-${index}`, productName: `Evidence item ${index + 1}`,
  quantity: '1', unit: 'kit', netSalesPaise: '10000', batchId: null,
}));
const problem = { sourceId: 'import-42', productId: '', date: '2026-10-10', netSalesPaise: '0', status: 'import_rejected', reason: 'Missing customer', voucherNumber: 'IMPORT-42', voucherType: 'Sales', voucherDate: '2026-10-10' };
for (const [device, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 1000 }]] as const) {
  test.describe(device, () => {
    test.use({ viewport });
    test('rapid instrument taps share the delayed detail read and show loading', async ({ page }) => {
      let detailRequests = 0;
      await page.route('**/api/instrument-economics', async route => {
        const view = route.request().headers()['x-stockflow-economics-view'];
        expect(view).not.toBe('full');
        if (view === 'summary') return route.fulfill({ json: summary });
        detailRequests++;
        await new Promise(resolve => setTimeout(resolve, 2000));
        await route.fulfill({ json: { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } });
      });
      await page.goto('/?view=instrument-economics');
      const add = page.locator('[data-instrument-row]').getByRole('button').first();
      await add.evaluate(button => { for (let i = 0; i < 3; i++) (button as HTMLButtonElement).click(); });
      await expect(add).toBeDisabled();
      await expect(add).toHaveAttribute('aria-busy', 'true');
      await expect(add).toContainText('Loading…');
      await expect.poll(() => detailRequests).toBe(1);
      await page.getByRole('region', { name: 'Selected target details' }).getByRole('button', { name: 'Add reagents', exact: true }).click();
      await page.getByText('Add a Tally item group', { exact: true }).click();
      await expect(page.getByRole('form', { name: 'Add group for an instrument' })).toBeVisible();
      await expect(add).toBeEnabled();
      await expect(add).toHaveAttribute('aria-busy', 'false');
      expect(detailRequests).toBe(1);
    });
    test('instrument details retain their open state until Close details', async ({ page }) => {
      let detailRequests = 0;
      await page.route('**/api/instrument-economics', async route => {
        const view = route.request().headers()['x-stockflow-economics-view'];
        expect(view).not.toBe('full');
        if (view === 'summary') return route.fulfill({ json: summary });
        detailRequests++;
        await route.fulfill({ json: { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } });
      });
      await page.goto('/?view=instrument-economics');
      const add = page.locator('[data-instrument-row]').getByRole('button').first();
      await add.click();
      await page.getByRole('region', { name: 'Selected target details' }).getByRole('button', { name: 'Add reagents', exact: true }).click();
      await page.getByText('Add a Tally item group', { exact: true }).click();
      await expect(page.getByRole('form', { name: 'Add group for an instrument' })).toBeVisible();
      const hide = page.getByRole('button', { name: 'Close details', exact: true });
      await expect(add).toHaveAttribute('aria-expanded', 'true');
      await hide.click();
      await expect(page.getByRole('form', { name: 'Add group for an instrument' })).toBeHidden();
      const closed = page.locator('[data-instrument-row]').getByRole('button').first();
      await expect(closed).toHaveAttribute('aria-expanded', 'false');
      expect(detailRequests).toBe(1);
    });
    test('failed instrument detail read has an inline alert and Retry opens the form', async ({ page }) => {
      let detailRequests = 0;
      await page.route('**/api/instrument-economics', async route => {
        const view = route.request().headers()['x-stockflow-economics-view'];
        expect(view).not.toBe('full');
        if (view === 'summary') return route.fulfill({ json: summary });
        detailRequests++;
        if (detailRequests === 1) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          return route.fulfill({ status: 502, json: { error: 'Detail unavailable' } });
        }
        return route.fulfill({ json: { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } });
      });
      await page.goto('/?view=instrument-economics');
      const card = page.getByRole('region', { name: 'Economic targets', exact: true });
      await card.locator('[data-instrument-row]').first().getByRole('button').first().click();
      await expect(card.getByRole('alert')).toContainText("Couldn't load the instrument details.");
      const retry = card.getByRole('button', { name: 'Retry loading instrument details', exact: true });
      await expect(retry).toHaveText('Retry');
      await retry.click();
      await page.getByRole('region', { name: 'Selected target details' }).getByRole('button', { name: 'Add reagents', exact: true }).click();
      await page.getByText('Add a Tally item group', { exact: true }).click();
      await expect(card.getByRole('form', { name: 'Add group for an instrument' })).toBeVisible();
      await expect(card.getByRole('alert')).toHaveCount(0);
      expect(detailRequests).toBe(2);
    });
    test('all actions, import review and paged evidence never request full', async ({ page }) => {
      const views: string[] = [];
      const offsets: number[] = [];
      const exceptionLimits: number[] = [];
      page.on('request', request => {
        const view = request.headers()['x-stockflow-economics-view'];
        if (view) views.push(view);
      });
      await page.route('**/api/instrument-economics', route => {
        const view = route.request().headers()['x-stockflow-economics-view'];
        return route.fulfill({ json: view === 'summary' ? summary : { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } });
      });
      await page.route('**/api/instrument-economics/exceptions**', route => {
        const params = new URL(route.request().url()).searchParams;
        const limit = Number(params.get('limit')); exceptionLimits.push(limit);
        // Import review asks for import_rejected only; the Advanced Exceptions tab reads all statuses in pages of 50.
        const status = params.get('status');
        expect(status).toBe('import_rejected');
        return route.fulfill({ json: { rows: [problem], groups: [], total: 1, limit, offset: 0 } });
      });
      await page.route('**/api/instrument-economics/lines**', route => {
        const params = new URL(route.request().url()).searchParams;
        const limit = Number(params.get('limit')); const offset = Number(params.get('offset'));
        offsets.push(offset);
        expect(limit).toBe(50);
        return route.fulfill({ json: { rows: lines.slice(offset, offset + limit), total: lines.length, limit, offset } });
      });
      await page.goto('/?view=instrument-economics');
      await expect(page.getByRole('region', { name: 'Economic targets' })).toBeVisible();
      await page.getByRole('button', { name: /^Accounts review / }).first().click();
      await page.getByText('Show document details (1)', { exact: true }).click();
      await expect(page.getByText('Sales invoice IMPORT-42', { exact: false })).toBeVisible();
      expect(exceptionLimits.sort((a, b) => a - b)).toEqual([1, 200]);
      await page.getByRole('button', { name: 'Back to instruments', exact: true }).click();
      await openDetailAction(page, page.locator('[data-instrument-row]'), 'More');
      await expect(page.getByLabel('Action', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: /^Instruments / }).click();
      await openDetailAction(page, page.locator('[data-instrument-row]'), 'More');
      await expect(page.getByLabel('Action', { exact: true })).toBeVisible();
      await page.getByRole('region', { name: 'Sales coverage', exact: true }).locator(':scope > details > summary').click();
      expect(offsets).toEqual([]);
      const evidence = page.locator('details').filter({ has: page.locator(':scope > summary').filter({ hasText: 'Current source line evidence' }) });
      await evidence.locator('summary').click();
      await expect(evidence.locator('summary')).toHaveText('Current source line evidence (51)');
      await expect(evidence.locator('li')).toHaveCount(50);
      await evidence.getByRole('button', { name: 'Show more', exact: true }).click();
      await expect(evidence.locator('li')).toHaveCount(51);
      await expect(evidence.getByText('Evidence item 51 (product-50)', { exact: false })).toBeVisible();
      await expect(evidence.getByRole('button', { name: 'Show more', exact: true })).toHaveCount(0);
      expect(offsets).toEqual([0, 50]);
      expect(views).toEqual(['summary', 'detail_slim']);
      expect(views).not.toContain('full');
    });
  });
}

async function openDetailAction(page: import('@playwright/test').Page, row: import('@playwright/test').Locator, name: string | RegExp) {
  const toggle = row.getByRole('button').first();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const panel = page.getByRole('region', { name: 'Selected target details', exact: true });
  await expect(panel).toBeVisible();
  await expect(row.getByRole('button', { name: /^(More|Add reagents|Reagents \d+)$/ })).toHaveCount(0);
  await panel.getByRole('button', { name, exact: true }).click();
}
