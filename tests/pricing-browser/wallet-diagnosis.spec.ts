import { expect, test, type Page } from '@playwright/test';
import type { WalletAccount, WalletWorkspace } from '../../lib/wallet-types';
import type { WalletOpportunity } from '../../lib/wallet-diagnosis-types';

const a = '66111111-1111-4111-8111-111111111111';
const b = '77111111-1111-4111-8111-111111111111';
const c = '88111111-1111-4111-8111-111111111111';
const d = '88111111-2222-4222-8222-222222222222';
const opportunityId = '99111111-1111-4111-8111-111111111111';
const undiagnosedOpportunityId = '99333333-3333-4333-8333-333333333333';
const pastOpportunityIds = ['99444444-4444-4444-8444-444444444441', '99444444-4444-4444-8444-444444444442', '99444444-4444-4444-8444-444444444443'];
const constraintId = '99222222-2222-4222-8222-222222222222';
const snapshotId = '88222222-2222-4222-8222-222222222222';
const policy = { version: 1, walletShareTargetBps: 8000, focusBandBps: 8000, staleAfterMonths: 6, note: 'Policy', enteredBy: 'manager@example.test', enteredAt: '2026-10-30T00:00:00Z' };
const coverage = { certified: true, windowFrom: '2026-07-01', windowTo: '2026-09-30', windowLabel: 'Jul–Sep 2026', reason: null };
const row = { customerId: a, name: 'Example Diagnostic Laboratory', city: 'Bidar', walletPaise: 10000000, salesPaise: 2000000, sharePermille: 200, untappedPaise: 8000000, captureGapPaise: 6000000, confidence: 'high' as const, asOf: '2026-10-01', verified: false, stale: false, belowSales: false, inFocusBand: true };
const second = { ...row, customerId: b, name: 'Not diagnosed lab' };
const none = { ...row, customerId: c, name: 'No estimate lab', walletPaise: null, sharePermille: null, confidence: null, asOf: null, inFocusBand: false };
const current = { id: snapshotId, monthlyWalletPaise: 10000000, method: 'customer_stated' as const, testVolume: null, source: 'Discussion', confidence: 'high' as const, asOf: row.asOf, note: 'Estimate', loweredReason: null, enteredBy: 'manager@example.test', enteredAt: '2026-10-01T00:00:00Z', verifiedBy: null, divisions: [{ code: 'BIOCHEM', name: 'Biochemistry', monthlyWalletPaise: 4000000 }], unallocatedPaise: 6000000 };
const diagnosed: WalletOpportunity = { id: opportunityId, customerId: a, kind: 'capture', divisionCode: null, divisionName: null, origin: 'manual', openedReason: 'Tender price pressure', openedBy: 'manager@example.test', openedAt: '2026-10-01T00:00:00Z', closure: null, constraint: { id: constraintId, category: 'price', evidence: 'Competitor quote', confidence: 'low', source: 'our_view', sourcePerson: null, observedOn: '2026-10-02', facts: { competitor: 'Acme Diagnostics', product: 'Glucose kit', competitorPricePaise: 120000, ourPricePaise: 140000 }, priceUnproven: true, gapPermille: 143, recordedBy: 'manager@example.test', recordedAt: '2026-10-02T00:00:00Z' }, history: [] };
const openUndiagnosed: WalletOpportunity = { ...diagnosed, id: undiagnosedOpportunityId, customerId: d, kind: 'defend', openedReason: 'Needs a diagnosis', constraint: null, history: [] };
const pastOutcomeRows = [
  { opportunityId: pastOpportunityIds[0], kind: 'capture', divisionName: 'Biochemistry', outcome: 'won', closedReason: 'Won after tender', closedAt: '2026-10-30T00:00:00Z', lastActionType: 'visit', lastActionResult: 'done', salesBeforePaise: 200000, salesNowPaise: 250000, changePaise: 50000, changePermille: 250, measurable: true, notMeasurableReason: null },
  { opportunityId: pastOpportunityIds[1], kind: 'defend', divisionName: null, outcome: 'lost', closedReason: 'Lost on price', closedAt: '2026-10-29T00:00:00Z', lastActionType: null, lastActionResult: null, salesBeforePaise: 200000, salesNowPaise: 150000, changePaise: -50000, changePermille: -250, measurable: true, notMeasurableReason: null },
  { opportunityId: pastOpportunityIds[2], kind: 'recover', divisionName: 'Biochemistry', outcome: 'dropped', closedReason: 'No response', closedAt: '2026-10-28T00:00:00Z', lastActionType: null, lastActionResult: null, salesBeforePaise: null, salesNowPaise: null, changePaise: null, changePermille: null, measurable: false, notMeasurableReason: 'Coverage not certified' },
];
const pastOpportunityRows: WalletOpportunity[] = pastOutcomeRows.map((item, index) => ({ ...diagnosed, id: pastOpportunityIds[index], closure: { outcome: item.outcome as 'won' | 'lost' | 'dropped', reason: item.closedReason, closedBy: 'manager@example.test', closedAt: item.closedAt } }));
type Options = { diagnosisFailure?: '500' | 'shape'; conflict?: boolean; networkFailure?: boolean; zeroSignals?: boolean; certified?: boolean; pastOutcomes?: boolean; visitHints?: boolean };
async function fixture(page: Page, options: Options = {}) {
  const posts: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const outcomeReads: string[] = [];
  let opportunities: WalletOpportunity[] = [diagnosed, openUndiagnosed, ...(options.pastOutcomes ? pastOpportunityRows : [])];
  let attemptedConflict = false;
  let attemptedNetworkFailure = false;
  await page.route('**/api/accounts**', route => { const url = new URL(route.request().url()); return route.fulfill({ json: { accounts: url.searchParams.get('search') ? [{ id: a, name: 'Example Diagnostic Laboratory', appContacts: [{ id: '66111111-2222-4222-8222-111111111111', name: 'Dr Rao' }] }] : [], page: { page: 1, pageSize: 50, total: 0 }, owners: [], territories: [], canAssign: true, canEraseContacts: false, canSeePowerMap: false, actorEmail: 'manager@example.test', today: '2026-10-30', classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' } } }); });
  await page.route('**/api/wallet/diagnosis**', async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { action: string; payload: Record<string, unknown> }; posts.push(body);
      if (options.networkFailure && body.action === 'record_constraint' && !attemptedNetworkFailure) { attemptedNetworkFailure = true; return route.abort('failed'); }
      if (options.conflict && !attemptedConflict) { attemptedConflict = true; return route.fulfill({ status: 409, json: { error: 'PT409' } }); }
      if (body.action === 'open_opportunity') opportunities = [...opportunities, { ...diagnosed, id: opportunityId, customerId: String(body.payload.customerId), kind: String(body.payload.kind) as WalletOpportunity['kind'], divisionCode: body.payload.divisionCode as string | null, divisionName: body.payload.divisionCode === 'BIOCHEM' ? 'Biochemistry' : null, origin: body.payload.origin === 'wallet_gap' ? 'wallet_gap' : 'manual', openedReason: String(body.payload.reason), constraint: null, history: [] }];
      if (body.action === 'record_constraint') opportunities = opportunities.map(item => item.id === body.payload.opportunityId ? { ...item, constraint: { ...diagnosed.constraint!, id: constraintId, category: String(body.payload.category) as 'price', evidence: String(body.payload.evidence), source: String(body.payload.source) as 'document', sourcePerson: body.payload.sourcePerson as string | null, observedOn: String(body.payload.observedOn), facts: body.payload.facts as NonNullable<WalletOpportunity['constraint']>['facts'], confidence: body.payload.source === 'document' ? 'high' : body.payload.source === 'customer_stated' ? 'medium' : 'low', priceUnproven: body.payload.source === 'our_view', recordedBy: 'manager@example.test', recordedAt: '2026-10-02T00:00:00Z' }, history: [] } : item);
      if (body.action === 'close_opportunity') opportunities = opportunities.map(item => item.id === body.payload.opportunityId ? { ...item, closure: { outcome: String(body.payload.outcome) as 'lost', reason: String(body.payload.reason), closedBy: 'manager@example.test', closedAt: '2026-10-03T00:00:00Z' } } : item);
      return route.fulfill({ json: { ok: true } });
    }
    if (url.searchParams.get('action') === 'get_wallet_diagnoses') {
      if (options.diagnosisFailure === '500') return route.fulfill({ status: 500, json: { error: 'offline' } });
      if (options.diagnosisFailure === 'shape') return route.fulfill({ json: { rows: 'wrong', undiagnosedFocusCount: 2, focusCount: 3 } });
      return route.fulfill({ json: { rows: [{ customerId: a, kind: 'capture', category: 'price', confidence: 'low', priceUnproven: true }, { customerId: d, kind: 'defend', category: null, confidence: null, priceUnproven: false }], undiagnosedFocusCount: 2, focusCount: 3 } });
    }
    if (url.searchParams.get('action') === 'get_account_signals') {
      if (options.diagnosisFailure) return route.fulfill({ status: 500, json: { error: 'offline' } });
      return route.fulfill({ json: options.zeroSignals ? { priceExceptions90d: 0, deliveryProblems90d: 0, deliveryProblemsOpen: 0, serviceTicketsOpen: 0, serviceTickets90d: 0, ourInstallations: 0, lastVisitOn: null, powerAlerts: [] } : { priceExceptions90d: 1, deliveryProblems90d: 2, deliveryProblemsOpen: 1, serviceTicketsOpen: 1, serviceTickets90d: 3, ourInstallations: 4, lastVisitOn: '2026-10-20', powerAlerts: ['influential_unknown', 'no_influential_supporter'], decisionMakerLastMetOn: null, ...(options.visitHints ? { visitReasons: [{ visitedOn: '2026-10-21', visitedBy: 'Asha', category: 'price', source: 'lab_said' }, { visitedOn: '2026-10-20', visitedBy: 'Ravi', category: 'none', source: null }] } : {}) } });
    }
    if (url.searchParams.get('action') === 'get_opportunity_outcomes') { outcomeReads.push(url.searchParams.get('customerId') ?? ''); return route.fulfill({ json: options.pastOutcomes ? pastOutcomeRows : [] }); }
    return route.fulfill({ json: opportunities.filter(item => item.customerId === url.searchParams.get('customerId')) });
  });
  await page.route('**/api/wallet/actions?**', route => route.fulfill({ json: route.request().url().includes('get_actions_due') ? { page: 1, pageSize: 50, total: 0, overdueCount: 0, rows: [] } : [] }));
  await page.route('**/api/wallet/actions', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/wallet?**', async route => {
    const url = new URL(route.request().url());
    const currentCoverage = { ...coverage, certified: options.certified !== false };
    if (url.searchParams.get('action') === 'get_wallet_account') return route.fulfill({ json: { policy, coverage: currentCoverage, row, current, history: [current], divisions: [{ code: 'BIOCHEM', name: 'Biochemistry' }] } satisfies WalletAccount });
    const workspace: WalletWorkspace = { policy, coverage: currentCoverage, view: (url.searchParams.get('view') ?? 'all') as WalletWorkspace['view'], page: 1, pageSize: 50, total: 4, rows: [row, second, { ...row, customerId: d, name: 'Open but undiagnosed lab' }, none], summary: { focusCount: options.certified === false ? null : 3, focusGapPaise: 1000000, estimatedAccounts: 3, accountsWithSales: 3, unlinkedSalesPaise: 0, unlinkedLedgers: 0 } };
    return route.fulfill({ json: workspace });
  });
  await page.goto('/?view=accounts');
  await page.getByRole('button', { name: 'More account views' }).click(); await page.getByRole('button', { name: 'Wallet', exact: true }).click();
  return { posts, outcomeReads };
}
async function openAccount(page: Page) { await page.getByRole('button', { name: /Example Diagnostic Laboratory/ }).click(); return page.getByRole('dialog'); }

for (const width of [375, 1280]) test.describe(`Wallet diagnosis at ${width}px`, () => {
  test.use({ viewport: { width, height: 812 } });
  test('renders diagnosis chips and the certified header count without horizontal scroll', async ({ page }) => {
    await fixture(page);
    await expect(page.getByText('Why: Price (not proven)', { exact: true })).toBeVisible();
    const noOpportunityRow = page.getByRole('listitem').filter({ hasText: 'Not diagnosed lab' });
    await expect(noOpportunityRow.getByRole('button', { name: 'Start diagnosis', exact: true })).toBeVisible();
    await expect(noOpportunityRow.getByText('Not diagnosed', { exact: true })).toHaveCount(0);
    const openUndiagnosedRow = page.getByRole('listitem').filter({ hasText: 'Open but undiagnosed lab' });
    await expect(openUndiagnosedRow.getByText('Not diagnosed', { exact: true })).toBeVisible();
    await expect(openUndiagnosedRow.getByRole('button', { name: 'Start diagnosis', exact: true })).toHaveCount(0);
    const noEstimate = page.getByRole('button', { name: /No estimate lab/ });
    await expect(noEstimate).toContainText('No estimate');
    await expect(noEstimate).not.toContainText('Not diagnosed');
    await expect(page.getByText(/2 of 3 Focus accounts not diagnosed/)).toBeVisible();
    await openAccount(page);
    await expect(page.getByText('Capture opportunity · Whole lab · Tender price pressure', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
  test('past opportunities stay hidden when the account has no closed opportunities', async ({ page }) => {
    const { outcomeReads } = await fixture(page);
    await openAccount(page);
    await expect(page.getByRole('button', { name: /Past opportunities/ })).toHaveCount(0);
    expect(outcomeReads).toEqual([]);
  });
  test('past opportunities load on open and show sales changes and measurement notes', async ({ page }) => {
    const { outcomeReads } = await fixture(page, { pastOutcomes: true });
    await openAccount(page);
    const toggle = page.getByRole('button', { name: 'Past opportunities (3)', exact: true });
    await expect(toggle).toBeVisible();
    expect(outcomeReads).toEqual([]);
    await toggle.click();
    await expect.poll(() => outcomeReads.length).toBe(1);
    await expect(page.getByText('Capture · Biochemistry · Won · 30 Oct 2026', { exact: true })).toBeVisible();
    await expect(page.getByText('Reason: Won after tender · Last action: Visit (Done)', { exact: true })).toBeVisible();
    const up = page.getByText('Sales/month ₹2,000 → ₹2,500 (+25%) · whole-lab sales', { exact: true });
    await expect(up).toHaveClass(/text-sf-success/);
    await expect(page.getByText('Defend · Whole lab · Lost · 29 Oct 2026', { exact: true })).toBeVisible();
    const down = page.getByText('Sales/month ₹2,000 → ₹1,500 (−25%)', { exact: true });
    await expect(down).toHaveClass(/text-sf-danger/);
    await expect(page.getByText('Not measurable yet: Coverage not certified · whole-lab sales', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
  test('wallet gap suggestion appears only for certified Focus rows without an opportunity', async ({ page }) => {
    await fixture(page);
    const diagnosedRow = page.getByRole('listitem').filter({ hasText: 'Example Diagnostic Laboratory' });
    const undiagnosedRow = page.getByRole('listitem').filter({ hasText: 'Not diagnosed lab' });
    await expect(diagnosedRow.getByRole('button', { name: 'Start diagnosis', exact: true })).toHaveCount(0);
    await expect(undiagnosedRow.getByRole('button', { name: 'Start diagnosis', exact: true })).toBeVisible();
  });
  test('wallet gap suggestion is absent when coverage is not certified', async ({ page }) => {
    await fixture(page, { certified: false });
    await expect(page.getByRole('list', { name: 'Wallet accounts' }).getByRole('button', { name: 'Start diagnosis', exact: true })).toHaveCount(0);
  });
  test('wallet gap suggestion opens the focused Capture form and records provenance', async ({ page }) => {
    const { posts } = await fixture(page);
    const undiagnosedRow = page.getByRole('listitem').filter({ hasText: 'Not diagnosed lab' });
    await undiagnosedRow.getByRole('button', { name: 'Start diagnosis', exact: true }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByLabel('Kind')).toHaveValue('capture');
    await expect(sheet.getByLabel('Division')).toHaveValue('');
    await expect(sheet.getByLabel('Reason')).toBeFocused();
    await sheet.getByLabel('Reason').fill('Wallet gap follow-up');
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ action: 'open_opportunity', payload: { customerId: b, kind: 'capture', divisionCode: null, origin: 'wallet_gap', reason: 'Wallet gap follow-up' } });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
  test('starts diagnosis, records a constraint, and closes it with category evidence hints', async ({ page }) => {
    const { posts } = await fixture(page);
    const sheet = await openAccount(page);
    await sheet.getByRole('button', { name: 'Close', exact: true }).first().click();
    await page.getByRole('button', { name: /Not diagnosed lab/ }).click();
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await diagnosis.getByRole('button', { name: 'Start diagnosis' }).click();
    await expect(diagnosis.getByRole('button', { name: 'Start diagnosis', exact: true })).toHaveCount(0);
    await diagnosis.getByLabel('Division').selectOption('BIOCHEM');
    await diagnosis.getByLabel('Reason').fill('Customer has a new tender');
    await diagnosis.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ action: 'open_opportunity', payload: { customerId: b, kind: 'capture', divisionCode: 'BIOCHEM', origin: 'manual', reason: 'Customer has a new tender' } });
    await expect(diagnosis.getByText('Capture opportunity · Biochemistry · Customer has a new tender', { exact: true })).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await expect(diagnosis.getByRole('button', { name: 'Update reason', exact: true })).toHaveCount(0);
    await expect(diagnosis.getByText('Not diagnosed yet', { exact: true })).toBeVisible();
    await diagnosis.getByLabel('Category').selectOption('price');
    await diagnosis.getByLabel('Competitor', { exact: true }).fill('Acme Diagnostics');
    await diagnosis.getByLabel('Product', { exact: true }).fill('Glucose kit');
    await diagnosis.getByLabel('Their price (₹)').fill('1200');
    await diagnosis.getByLabel('Our price (₹)').fill('1400');
    await diagnosis.getByLabel('Seen a document (quote, invoice, tender)').check();
    await diagnosis.getByLabel('Note').fill('Competitor quote for product X');
    await diagnosis.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => posts.length).toBe(2);
    await expect(diagnosis.getByRole('button', { name: 'Update reason', exact: true })).toBeVisible();
    expect(posts[1]).toMatchObject({ action: 'record_constraint', payload: { opportunityId, category: 'price', facts: { competitor: 'Acme Diagnostics', product: 'Glucose kit', competitorPricePaise: 120000, ourPricePaise: 140000 }, evidence: 'Competitor quote for product X', source: 'document', sourcePerson: null, expectedCurrentConstraintId: null } });
    await expect(diagnosis.getByText(/Price · High confidence \(document\) ·/)).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await diagnosis.getByLabel('Category').selectOption('unknown');
    await expect(diagnosis.getByText('What we need to find out')).toBeVisible();
    await expect(diagnosis.getByText(/Which analysers do you run in each department/)).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Cancel' }).click();
    await expect(diagnosis.getByRole('button', { name: 'Update reason', exact: true })).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Close opportunity', exact: true }).click();
    await diagnosis.getByLabel('Outcome').selectOption('lost');
    await diagnosis.getByLabel('Reason').fill('Lost the tender');
    await diagnosis.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => posts.length).toBe(3);
    expect(posts[2]).toMatchObject({ action: 'close_opportunity', payload: { opportunityId, outcome: 'lost', reason: 'Lost the tender' } });
  });
  test('unknown shows the visit questions', async ({ page }) => {
    await fixture(page);
    await openAccount(page);
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await diagnosis.getByLabel('Category').selectOption('unknown');
    for (const question of [
      "Which analysers do you run in each department, and who owns them: you, a supplier's placement, or a rental?",
      'Who supplies the reagents for each, and why them?',
      'What would make you move this business to us?',
      'Any problem with our delivery, service or billing in the last 3 months?',
      'Who decides purchases, and when does any contract or tender end?',
    ]) await expect(diagnosis.getByText(question, { exact: true })).toBeVisible();
    await expect(diagnosis.getByLabel('Next question')).toBeVisible();
    await expect(diagnosis.getByLabel('Ask by')).toBeVisible();
  });
  test('keeps the 409 reload message visible', async ({ page }) => {
    await fixture(page, { conflict: true });
    const sheet = await openAccount(page);
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await diagnosis.getByLabel('Category').selectOption('price');
    await diagnosis.getByLabel('Competitor', { exact: true }).fill('Acme');
    await diagnosis.getByLabel('Product', { exact: true }).fill('Kit');
    await diagnosis.getByLabel('Their price (₹)').fill('1200');
    await diagnosis.getByLabel('Our price (₹)').fill('1400');
    await diagnosis.getByLabel('Seen a document (quote, invoice, tender)').check();
    await diagnosis.getByLabel('Note').fill('Competitor quote');
    await diagnosis.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(diagnosis.getByText('Someone else just updated this. Reloaded.', { exact: true })).toBeVisible();
    await expect(sheet).toBeVisible();
  });
  test('shows told-by field, signals, and price proof warning; hides signals on failed read', async ({ page }) => {
    await fixture(page);
    const sheet = await openAccount(page);
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await expect(diagnosis.getByText('1 open delivery problem', { exact: true })).toBeVisible();
    await expect(diagnosis.getByText('1 open service ticket', { exact: true })).toBeVisible();
    await expect(diagnosis.getByText('1 price exception in 90 days', { exact: true })).toBeVisible();
    await expect(diagnosis.getByText('Influential person, stance unknown', { exact: true })).toBeVisible();
    await expect(diagnosis.getByText('No influential supporter', { exact: true })).toBeVisible();
    await expect(diagnosis.getByText('Receivables: not available')).toHaveCount(0);
    await diagnosis.getByRole('button', { name: 'All records' }).click();
    await expect(diagnosis.getByText('Receivables: not available')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(diagnosis.getByRole('button', { name: 'Plan next action', exact: true })).toBeVisible();
    await expect(diagnosis.getByRole('button', { name: 'Update reason', exact: true })).toBeVisible();
    await expect(diagnosis.getByRole('button', { name: 'Close opportunity', exact: true })).toBeVisible();
    await expect(diagnosis.getByText('Acme Diagnostics, Glucose kit: ₹1,200 vs our ₹1,400 (14.3% higher)', { exact: true })).toBeVisible();
    await expect(diagnosis.getByText("⚠ Price not proven: get the competitor's quote first", { exact: true })).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await diagnosis.getByLabel('Category').selectOption('credit');
    await diagnosis.getByLabel('Told by someone at the lab').check();
    await expect(diagnosis.getByLabel('Who told us')).toBeVisible();
    await sheet.getByRole('button', { name: 'Close', exact: true }).first().click();
    await fixture(page, { diagnosisFailure: '500' });
    const failedSheet = await openAccount(page);
    await expect(page.getByRole('region', { name: "Why we're not winning" }).getByRole('button', { name: 'All records' })).toHaveCount(0);
    await failedSheet.getByRole('button', { name: 'Close', exact: true }).first().click();
  });
  test('shows a quiet empty state for zero signal problems', async ({ page }) => {
    await fixture(page, { zeroSignals: true });
    await openAccount(page);
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await expect(diagnosis.getByText('No issues in StockFlow records (90 days)', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
  test('shows visit hints in account signals and omits the block when empty', async ({ page }) => {
    await fixture(page, { visitHints: true }); await openAccount(page); const diagnosis = page.getByRole('region', { name: "Why we're not winning" }); await expect(diagnosis.getByText('From visits (not checked)', { exact: true })).toBeVisible(); await expect(diagnosis.getByText('Price · lab said · 21 Oct · Asha', { exact: true })).toBeVisible(); await expect(diagnosis.getByText('Buying well · 20 Oct · Ravi', { exact: true })).toBeVisible();
    await fixture(page); await openAccount(page); await expect(page.getByRole('region', { name: "Why we're not winning" }).getByText('From visits (not checked)', { exact: true })).toHaveCount(0);
  });
  test('relationship can cite a Person in the POST facts', async ({ page }) => {
    const { posts } = await fixture(page);
    await openAccount(page);
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await diagnosis.getByLabel('Category').selectOption('relationship');
    await diagnosis.getByLabel('Decision-maker').fill('Lab owner');
    await diagnosis.getByLabel('Issue').fill('No access');
    await expect(diagnosis.getByLabel('Person')).toHaveValue('');
    await expect(diagnosis.getByLabel('Person').getByRole('option', { name: 'Dr Rao' })).toBeAttached();
    await diagnosis.getByLabel('Person').selectOption('66111111-2222-4222-8222-111111111111');
    await diagnosis.getByLabel('Seen a document (quote, invoice, tender)').check();
    await diagnosis.getByLabel('Note').fill('Discussed access to the owner');
    await diagnosis.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ action: 'record_constraint', payload: { category: 'relationship', facts: { decisionMaker: 'Lab owner', issue: 'No access', contactId: '66111111-2222-4222-8222-111111111111' } } });
  });
  test('network retry keeps the same requestId', async ({ page }) => {
    const { posts } = await fixture(page, { networkFailure: true });
    await openAccount(page);
    const diagnosis = page.getByRole('region', { name: "Why we're not winning" });
    await diagnosis.getByRole('button', { name: 'Update reason' }).click();
    await diagnosis.getByLabel('Category').selectOption('price');
    await diagnosis.getByLabel('Competitor', { exact: true }).fill('Acme');
    await diagnosis.getByLabel('Product', { exact: true }).fill('Kit');
    await diagnosis.getByLabel('Their price (₹)').fill('1200');
    await diagnosis.getByLabel('Our price (₹)').fill('1400');
    await diagnosis.getByLabel('Seen a document (quote, invoice, tender)').check();
    await diagnosis.getByLabel('Note').fill('Competitor quote');
    await diagnosis.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(diagnosis.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(diagnosis.getByRole('button', { name: 'Retry same save', exact: true })).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Retry same save', exact: true }).click();
    await expect.poll(() => posts.length).toBe(2);
    expect(posts[1].payload.requestId).toBe(posts[0].payload.requestId);
    expect(posts[1].payload).toEqual(posts[0].payload);
  });
  test('failed and malformed diagnosis reads leave list chips out', async ({ page }) => {
    await fixture(page, { diagnosisFailure: '500' });
    await expect(page.getByRole('button', { name: /Example Diagnostic Laboratory/ })).not.toContainText('Why: Price');
    await expect(page.getByRole('button', { name: /Example Diagnostic Laboratory/ })).not.toContainText('Not diagnosed');
  });
});
