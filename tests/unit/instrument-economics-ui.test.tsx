import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// A small hook runner exercises the fetch/effect path without a browser dependency.
const hooks = vi.hoisted(() => ({ active: false, initial: true, cursor: 0, slots: [] as unknown[], effects: [] as (() => unknown)[] }));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: ((initial: unknown) => {
      if (!hooks.active) return actual.useState(initial);
      const index = hooks.cursor++;
      if (hooks.initial) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
      const slots = hooks.slots;
      return [slots[index], (value: unknown) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    }) as typeof actual.useState,
    useRef: ((initial: unknown) => {
      if (!hooks.active) return actual.useRef(initial);
      const index = hooks.cursor++;
      if (hooks.initial) hooks.slots[index] = { current: initial };
      return hooks.slots[index];
    }) as typeof actual.useRef,
    useCallback: ((callback: () => unknown, deps: unknown[]) => hooks.active ? callback : actual.useCallback(callback, deps)) as typeof actual.useCallback,
    useMemo: ((factory: () => unknown, deps: unknown[]) => hooks.active ? factory() : actual.useMemo(factory, deps)) as typeof actual.useMemo,
    useReducer: ((reducer: (state: unknown, action: unknown) => unknown, initial: unknown) => {
      if (!hooks.active) return actual.useReducer(reducer, initial);
      const index = hooks.cursor++; const slots = hooks.slots;
      if (hooks.initial) slots[index] = initial;
      return [slots[index], (action: unknown) => { slots[index] = reducer(slots[index], action); }];
    }) as typeof actual.useReducer,
    useId: () => hooks.active ? 'test-id' : actual.useId(),
    useEffect: ((effect: () => unknown, deps: unknown[]) => {
      if (!hooks.active) return actual.useEffect(effect as () => void, deps);
      if (hooks.initial) hooks.effects.push(effect);
    }) as typeof actual.useEffect,
  };
});
vi.mock('next/link', () => ({ default: 'a' }));
import { renderToStaticMarkup } from 'react-dom/server';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { SalesCoverageCard } from '@/components/sales-coverage-card';
import { CompanyEvidence, EvidenceHistory, MonthlyGpTrend, AccountsDocumentReview, CumulativeFinancialBreakdown, importProblemText, ImportProblemItem } from '@/components/instrument-economics-workspace';
import { SetupAddGroup, EconomicActionOptions, ProposedTargetReview, EconomicApprovalPreview, EconomicHealthBadge, EconomicTargetAdvancedDetails, EconomicTargetCard, InstrumentEconomicsWorkspace, economicCommandNotice, friendlyEconomicError, ItemGpBreakdown, reagentLifetime, reportingPeriodLabel, CommandForm } from '@/components/instrument-economics-workspace';
import { capitalBeyondManagementReview, capitalPreviewPaise, CostReviewContext, PurchaseCostVerificationFields } from '@/components/instrument-economics-evidence-forms';
import type { EconomicTarget, EconomicsWorkspaceData } from '@/lib/instrument-economics-types';

const target: EconomicTarget = {
  id: 'target-1', kind: 'placement', name: 'Central Lab', companyId: 'company-guid', customerId: 'customer-1', customerName: 'City Hospital',
  customerSourceId: 'canonical-customer-guid', siteId: 'site-1', modelId: 'model-1', installationId: null, effectiveFrom: '2026-01-01', effectiveTo: null,
  approval: 'approved', version: 2, capitalPaise: '1250500', revenuePaise: '590050', knownGpPaise: '175025', missingCostLines: 2,
  attributedLines: 5, recoveryPaise: '175025', outstandingPaise: '1075475', health: 'watch', forecastMonths: 18,
  expectation: { id: 'expectation-1', monthlyRevenuePaise: '100000', monthlyGpPaise: '25000', effectiveFrom: '2026-04-01', reason: 'Current approved baseline' },
};

describe('compact economics corrections', () => {
  it('only pre-ticks matching areas and saves explicit exclusions for unassigned items', async () => {
    const data = {
      targets: [target], businessDate: '2026-10-09', canManage: true,
      labAreas: [{ code: 'COAG', name: 'Coagulation' }, { code: 'HAEM', name: 'Haematology' }],
      itemAreas: [{ companyId: target.companyId, productId: 'coag', areaCode: 'COAG' }, { companyId: target.companyId, productId: 'haem', areaCode: 'HAEM' }],
      itemGroupCatalogs: [{ id: 'catalog', companyId: target.companyId, current: true, observedAt: '2026-10-09', groups: [{ id: 'group', name: 'Reagents', parentId: null, itemCount: 3 }], products: ['coag', 'haem', 'unassigned'].map(id => ({ id, name: id, groupId: 'group', unit: 'kit' })) }],
    } as unknown as EconomicsWorkspaceData;
    const runCommand = vi.fn().mockResolvedValue(null);
    const form = hookComponent(() => SetupAddGroup({ data, disabled: false, runCommand, onSuccess: vi.fn(), defaultTargetId: target.id }));
    const select = (suffix: string, value: string) => findElement(form.render(), element => element.type === 'select' && element.props.id.endsWith(suffix))!.props.onChange({ currentTarget: { value } });
    select('-group', 'group');
    select('-area', 'COAG');
    const checklist = () => findElement(form.render(), element => typeof element.type === 'function' && element.type.name === 'ItemChecklist')!;
    expect(checklist().props.isCounted('coag')).toBe(true);
    expect(checklist().props.isCounted('haem')).toBe(false);
    expect(checklist().props.isCounted('unassigned')).toBe(false);
    await findElement(form.render(), element => element.type === 'form')!.props.onSubmit({ preventDefault: vi.fn() });
    expect(runCommand.mock.calls[0][1].items.map((row: { productId: string }) => row.productId)).toEqual(['haem', 'unassigned']);
    checklist().props.toggle('unassigned', true);
    expect(checklist().props.isCounted('unassigned')).toBe(true);
    select('-area', 'HAEM');
    expect(checklist().props.isCounted('coag')).toBe(false);
    expect(checklist().props.isCounted('haem')).toBe(true);
    expect(checklist().props.isCounted('unassigned')).toBe(false);
  });
  it('submits the fixed capital target without a target picker', () => {
    const data = { targets: [target], policy: { reviewMonths: 36 }, canAdministrator: true } as unknown as EconomicsWorkspaceData;
    const html = renderToStaticMarkup(<CommandForm action="record_capital" data={data} disabled={false} busy={false} onSubmit={vi.fn()} defaultTargetId={target.id} />);
    expect(html).toContain(`type="hidden" name="targetId" value="${target.id}"`);
    expect(html).not.toContain('aria-label="Target"');
    expect(html).toContain('justify-self-start');
    expect(html).toContain('<div hidden="" class="min-w-0"><input type="hidden" name="targetId"');
  });
  it('blocks approval during a rebuild with a visible reason while retaining rejection', () => {
    const proposal = { ...target, approval: 'proposed' as const, approvalPreview: { status: 'actuals_only' as const, capitalPaise: '0', instrumentBillingPaise: '0', netInvestmentPaise: '0', expectedMonthlyGpPaise: null, expectedPaybackMonths: null, expectationId: null, expectationEffectiveFrom: null, policyId: 'policy-1', reviewMonths: 36, exceptionMonths: 48 } };
    const data = { generation: 'run-1', canApprove: true } as EconomicsWorkspaceData;
    const html = renderToStaticMarkup(<ProposedTargetReview target={proposal} data={data} disabled={false} figuresUpdating onSubmit={vi.fn()} />);
    expect(html).toContain('Figures updating');
    expect(html).toContain('<option value="approved" disabled="">Approve</option>');
    expect(html).toContain('<option value="rejected">Reject</option>');
  });
});

type TestElement = ReactElement<Record<string, any>>;
function findElement(node: unknown, predicate: (element: TestElement) => boolean): TestElement | null {
  if (Array.isArray(node)) {
    for (const child of node) { const found = findElement(child, predicate); if (found) return found; }
  } else if (isValidElement(node)) {
    const element = node as TestElement;
    if (predicate(element)) return element;
    for (const child of Object.values(element.props)) {
      if (Array.isArray(child) || isValidElement(child)) { const found = findElement(child, predicate); if (found) return found; }
    }
  }
  return null;
}
function hookComponent(render: () => ReactNode) {
  const slots: unknown[] = [];
  let initial = true;
  let effects: (() => unknown)[] = [];
  return {
    render() {
      hooks.active = true; hooks.initial = initial; hooks.cursor = 0; hooks.slots = slots; hooks.effects = [];
      try { const tree = render(); effects = hooks.effects; initial = false; return tree; }
      finally { hooks.active = false; }
    },
    effects() { for (const effect of effects) effect(); },
  };
}
async function detailScenario(background: boolean, rowTarget: EconomicTarget = target) {
  const timers: (() => void)[] = [];
  vi.stubGlobal('window', { setTimeout: (callback: () => void) => { timers.push(callback); return timers.length; }, clearTimeout: vi.fn(), sessionStorage: { getItem: () => null } });
  const summary = { actorEmail: 'manager@test.local', readView: 'summary', todoCount: 0, targets: [rowTarget], mappings: [], exceptions: [], leakage: [], cases: [], sourceLines: [], installations: [], customers: [], canManage: true, canApprove: true, canAct: true, generation: 'test-run', sourceLineCount: 0, unattributedPaise: '0', policy: { forecastWindowMonths: 3 } };
  let resolveRead: (response: Response) => void = () => undefined;
  const fetchMock = vi.fn((_url: string, options: RequestInit) => {
    if ((options.headers as Record<string, string>)['x-stockflow-economics-view'] === 'summary') return Promise.resolve(Response.json(summary));
    return new Promise<Response>(resolve => { resolveRead = resolve; });
  });
  vi.stubGlobal('fetch', fetchMock);
  const workspace = hookComponent(() => InstrumentEconomicsWorkspace());
  workspace.render(); workspace.effects();
  timers.shift()!();
  await vi.waitFor(() => expect(timers).toHaveLength(1));
  if (background) timers.shift()!();
  let placementElement = findElement(workspace.render(), element => typeof element.type === 'function' && element.type.name === 'InstrumentRow')!;
  const placement = hookComponent(() => (placementElement.type as (props: Record<string, unknown>) => ReactNode)(placementElement.props));
  const button = () => findElement(placement.render(), element => element.type === 'button' && 'aria-busy' in element.props)!;
  return {
    tap: () => button().props.onClick() as Promise<void>, button,
    coverage: () => findElement(workspace.render(), element => element.type === SalesCoverageCard)!,
    salesTap: () => findElement(placement.render(), element => element.type === 'button' && 'aria-expanded' in element.props)!.props.onClick() as Promise<void>,
    detailRequests: () => fetchMock.mock.calls.filter(([, options]) => (options.headers as Record<string, string>)['x-stockflow-economics-view'] === 'detail_slim'),
    finish: (success: boolean) => resolveRead(Response.json(success ? { ...summary, readView: 'detail', targets: [], targetExtras: summary.targets.map(({ id }) => ({ id, itemBreakdown: [] })) } : { error: 'Detail unavailable' }, { status: success ? 200 : 502 })),
    form: () => {
      placementElement = findElement(workspace.render(), element => typeof element.type === 'function' && element.type.name === 'InstrumentRow')!;
      const reagents = findElement(placement.render(), element => element.type === 'details' && element.props.children?.[0]?.props?.children === 'Reagents');
      if (reagents) reagents.props.onToggle({ currentTarget: { open: true } });
      return findElement(placement.render(), element => typeof element.type === 'function' && element.type.name === 'RowReagents');
    },
    failure: () => {
      const element = findElement(placement.render(), element => typeof element.type === 'function' && element.type.name === 'InstrumentDetailFailure');
      return element ? (element.type as (props: Record<string, unknown>) => ReactElement)(element.props) : null;
    },
    row: () => findElement(placement.render(), element => element.type === 'tr' && element.props['data-instrument-row'] === target.id),
    reagentDisclosure: () => findElement(placement.render(), element => element.type === 'details' && element.props.children?.[0]?.props?.children === 'Reagents'),
    cleanup: () => { hooks.active = false; vi.unstubAllGlobals(); },
  };
}

describe('instrument economics presentation', () => {
  it('shows company evidence only while sales coverage is open and requests detail once per open', async () => {
    const scenario = await detailScenario(false);
    try {
      const coverage = scenario.coverage();
      expect(coverage.props.extra.type).toBe(CompanyEvidence);
      const onOpen = vi.fn<() => void>(() => { coverage.props.onOpen(); });
      const loaded = SalesCoverageCard({ ...coverage.props, roles: ['management'], onOpen })!;
      const card = hookComponent(() => (loaded.type as (props: Record<string, unknown>) => ReactNode)(loaded.props));
      const evidence = () => findElement(card.render(), element => element.type === CompanyEvidence);
      const toggle = (open: boolean) => findElement(card.render(), element => element.type === 'details')!.props.onToggle({ currentTarget: { open } });
      expect(evidence()).toBeNull();
      expect(onOpen).not.toHaveBeenCalled();
      toggle(true);
      expect(evidence()?.props.data).toBe(coverage.props.extra.props.data);
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(scenario.detailRequests()).toHaveLength(1);
      void card.render();
      expect(onOpen).toHaveBeenCalledTimes(1);
      toggle(false);
      expect(evidence()).toBeNull();
      expect(onOpen).toHaveBeenCalledTimes(1);
      toggle(true);
      expect(evidence()).not.toBeNull();
      expect(onOpen).toHaveBeenCalledTimes(2);
      // Reopening shares the workspace's pending detail read.
      expect(scenario.detailRequests()).toHaveLength(1);
      toggle(false);
      expect(evidence()).toBeNull();
      scenario.finish(true);
    } finally { scenario.cleanup(); }
  });
  it('marks surplus with missing purchase costs as unconfirmed only above capital', async () => {
    for (const recoveryPaise of ['1350500', target.capitalPaise, '1200500']) {
      const scenario = await detailScenario(false, { ...target, recoveryPaise, outstandingPaise: '0', missingCostLines: 2 });
      try {
        const html = renderToStaticMarkup(scenario.row());
        if (recoveryPaise === '1350500') {
          expect(html).toContain('Surplus ₹1,000*');
          expect(html).toContain('Paid back*');
        } else {
          expect(html).not.toContain('surplus');
          expect(html).not.toContain('(unconfirmed)');
        }
      } finally { scenario.cleanup(); }
    }
  });
  it.each(['create_target', 'set_allocation'] as const)('%s suggests existing sites and warns about a new spelling without blocking submit', action => {
    const data: EconomicsWorkspaceData = {
      actorEmail: 'manager@test.local', targets: [
        { ...target, customerSourceId: 'L', customerName: 'Lab L', siteId: 'MS Palya' },
        { ...target, id: 'target-2', customerSourceId: 'L', customerName: 'Lab L', siteId: 'MS Palya' },
      ], customers: [], installations: [], mappings: [], exceptions: [], leakage: [], cases: [],
      canManage: true, canApprove: false, canAct: true, generation: null, lastRebuiltAt: null, sourceImportedAt: null,
      sourceLineCount: 0, unattributedPaise: '0', reportingFrom: '2026-09-01', reportingTo: '2026-10-01',
      policy: { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48, forecastWindowMonths: 3, watchRevenuePercent: 80, criticalRevenuePercent: 50 },
    };
    class TestInput { value = ''; }
    vi.stubGlobal('HTMLInputElement', TestInput);
    try {
      const onSubmit = vi.fn(async () => undefined);
      const form = hookComponent(() => CommandForm({ action, data, disabled: false, busy: false, onSubmit }));
      const tree = form.render();
      const field = findElement(tree, element => element.props.field?.name === 'siteId')!;
      const site = hookComponent(() => (field.type as (props: Record<string, unknown>) => ReactNode)(field.props));
      const input = () => findElement(site.render(), element => element.type === 'input')!;
      const customer = new TestInput();
      const namedItem = vi.fn(() => customer);
      const typeSite = (value: string) => input().props.onChange({ currentTarget: { value, form: { elements: { namedItem } } } });
      const status = () => findElement(site.render(), element => element.props.role === 'status');
      expect(input().props.list).toBe('economic-site-options');
      const datalist = findElement(site.render(), element => element.type === 'datalist' && element.props.id === 'economic-site-options')!;
      expect(renderToStaticMarkup(datalist)).toContain('<option value="MS Palya">Lab L</option>');
      expect(datalist.props.children).toHaveLength(1);
      customer.value = 'L';
      typeSite('MS Palya');
      expect(input().props.value).toBe('MS Palya');
      expect(status()).toBeNull();
      typeSite('M S palya');
      expect(status()?.props.children).toBe('This lab already uses site "MS Palya". A different site name stops reagents without a site from counting. Did you mean "MS Palya"?');
      expect(status()?.props.className).toBe('text-xs text-sf-warning');
      const event = { preventDefault: vi.fn() };
      (tree as TestElement).props.onSubmit(event);
      expect(onSubmit).toHaveBeenCalledWith(event, action);
      expect(event.preventDefault).not.toHaveBeenCalled();
      typeSite('New site');
      expect(status()?.props.children).not.toContain('Did you mean');
      typeSite('   ');
      expect(status()).toBeNull();
      customer.value = 'lab-with-no-targets';
      typeSite('M S palya');
      expect(status()).toBeNull();
      expect(namedItem).toHaveBeenCalledTimes(5);
      expect(namedItem).toHaveBeenLastCalledWith('customerSourceId');
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([false, true])('three instrument detail taps share one pending detail read (background=%s)', async background => {
    const scenario = await detailScenario(background);
    try {
      const taps = [scenario.tap(), scenario.tap(), scenario.tap(), scenario.salesTap()];
      expect(scenario.detailRequests()).toHaveLength(1);
      const button = scenario.button();
      expect(button.props.disabled).toBe(true);
      expect(button.props['aria-busy']).toBe(true);
      expect(renderToStaticMarkup(button)).toContain('Loading…');
      scenario.finish(true);
      await Promise.all(taps);
      expect(scenario.form()).toBeTruthy();
      expect(scenario.reagentDisclosure()?.props.open).toBe(true);
      expect(renderToStaticMarkup(scenario.row())).toContain('₹1,750.25');
      expect(renderToStaticMarkup(scenario.row())).toContain('₹12,505');
      expect(renderToStaticMarkup(scenario.row())).not.toContain('₹12,505.00');
      expect(scenario.button().props['aria-busy']).toBe(false);
      expect(scenario.detailRequests()).toHaveLength(1);
    } finally { scenario.cleanup(); }
  });
  it('shows a failed instrument detail read and Retry retains access to reagents', async () => {
    const scenario = await detailScenario(false);
    try {
      const tap = scenario.tap();
      scenario.finish(false);
      await tap;
      const failure = scenario.failure();
      const html = renderToStaticMarkup(failure);
      expect(html).toContain('role="alert"');
      expect(html).toContain('Couldn&#x27;t load the instrument details.');
      const retry = findElement(failure, element => element.props['aria-label'] === 'Retry loading instrument details')!;
      expect(retry.props.children).toContain('Retry');
      const retrying = retry.props.onClick();
      expect(scenario.detailRequests()).toHaveLength(2);
      scenario.finish(true);
      await retrying;
      expect(scenario.form()).toBeTruthy();
      expect(scenario.reagentDisclosure()?.props.open).toBe(true);
      expect(renderToStaticMarkup(scenario.row())).toContain('₹1,750.25');
      expect(renderToStaticMarkup(scenario.row())).toContain('₹12,505');
      expect(renderToStaticMarkup(scenario.row())).not.toContain('₹12,505.00');
      expect(scenario.failure()).toBeNull();
    } finally { scenario.cleanup(); }
  });
  it('loads Accounts review from the paged route, uses total and sorts loaded voucher dates', async () => {
    const row = { sourceId: 'fetch-import', productId: '', date: '2026-10-10', netSalesPaise: '0', status: 'import_rejected', reason: 'Missing customer', voucherNumber: 'FETCH-42', voucherType: 'Sales', voucherDate: '2026-10-10' };
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ rows: [{ ...row, voucherNumber: 'OLDER', voucherDate: '2026-10-01' }, row], groups: [], total: 240, limit: 200, offset: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    hooks.active = true; hooks.initial = true; hooks.cursor = 0; hooks.slots = []; hooks.effects = [];
    const data = { generation: 'fetch-generation', exceptions: [{ ...row, voucherNumber: 'STALE' }] } as unknown as EconomicsWorkspaceData;
    const render = () => { hooks.cursor = 0; return renderToStaticMarkup(AccountsDocumentReview({ data })); };
    try {
      expect(render()).toContain('Loading');
      hooks.initial = false;
      for (const effect of hooks.effects) effect();
      await vi.waitFor(() => {
        const html = render();
        expect(html).toContain('Sales invoice FETCH-42');
        expect(html).toContain('Tally documents needing review (240)');
        expect(html).toContain('Show more');
        expect(html).not.toContain('STALE');
        expect(html.indexOf('FETCH-42')).toBeLessThan(html.indexOf('OLDER'));
      });
      expect(fetchMock).toHaveBeenCalledWith('/api/instrument-economics/exceptions?status=import_rejected&limit=200&offset=0', { cache: 'no-store' });
    } finally {
      hooks.active = false;
      vi.unstubAllGlobals();
    }
  });
  it('has no full read callers or local purchase-line options', () => {
    const source = readFileSync('components/instrument-economics-workspace.tsx', 'utf8');
    expect(source).not.toContain("ensureView('full')");
    expect(source).not.toContain('loadAllSourceLines');
    expect(source).not.toContain("field.type === 'purchaseLine'");
  });
  it('shows free supply count and actual cost only for non-proposed targets with free lines', () => {
    const free = { ...target, freeLines: 2, freeCostPaise: '3200000' };
    const html = renderToStaticMarkup(<EconomicTargetCard target={free} />);
    expect(html).toContain('Free lines: 2, cost ₹32,000.00');
    for (const hidden of [{ ...free, freeLines: 0 }, target, { ...free, approval: 'proposed' as const }]) {
      expect(renderToStaticMarkup(<EconomicTargetCard target={hidden} />)).not.toContain('Free lines:');
    }
  });
  it('renders sales waiting for cost from the review context and keeps batch matching unchanged', () => {
    const sale: NonNullable<EconomicsWorkspaceData['sourceLines']>[number] = {
      id: 'review-sale', companyId: 'company-guid', voucherId: 'sale-voucher', voucherNumber: 'SALE-42', revision: '1', lineKey: '1', date: '2026-09-12',
      kind: 'sale', customerSourceId: 'canonical-customer-guid', productId: 'reagent-guid', productName: 'Albumin', quantity: '2', unit: 'kit', netSalesPaise: '20000', batchId: 'batch-a',
    };
    const purchase = { ...sale, id: 'review-purchase', kind: 'purchase' as const, voucherId: 'purchase-voucher', voucherNumber: 'PURCHASE-13', date: '2026-09-01', netSalesPaise: '10000' };
    const otherBatch = { ...purchase, id: 'other-batch', batchId: 'batch-b' };
    const lines = [sale, purchase, otherBatch];
    const attributionLines = [{ id: 'attribution', sourceLineId: sale.id, targetId: target.id, status: 'cost_unavailable', reason: 'Cost unavailable', shareBasisPoints: 10000, quantity: sale.quantity, revenuePaise: sale.netSalesPaise, costPaise: null, gpPaise: null, date: sale.date, voucherId: sale.voucherId, revision: sale.revision, productId: sale.productId, productName: 'Albumin', unit: sale.unit, costEvidence: null }];
    const review = { sales: [sale], salesTotal: 1, purchases: [purchase, otherBatch], purchasesTotal: 2 };
    const html = renderToStaticMarkup(<CostReviewContext.Provider value={{ review, lines, loading: false, error: false, retry: () => undefined, activate: () => undefined }}><PurchaseCostVerificationFields attributionLines={attributionLines} /></CostReviewContext.Provider>);
    expect(html).toContain('1 sale line needs cost evidence.');
    expect(html).toContain('1 ready to check against one purchase');
    expect(html).toContain('Albumin · 1 purchase match · 2 kit · 2026-09-12 · SALE-42');
    expect(html).not.toContain('2 possible purchases');
  });
  it('disables cost review selection while loading and offers Retry on an error', () => {
    const renderReview = (loading: boolean, error: boolean) => renderToStaticMarkup(<CostReviewContext.Provider value={{ review: null, lines: [], loading, error, retry: () => undefined, activate: () => undefined }}><PurchaseCostVerificationFields /></CostReviewContext.Provider>);
    const loading = renderReview(true, false);
    expect(loading).toMatch(/<select[^>]*aria-label="Sale needing cost"[^>]*disabled=""/);
    expect(loading).toContain('Loading sales…');
    const error = renderReview(false, true);
    expect(error).toContain('Could not load sales.');
    expect(error).toMatch(/<button[^>]*type="button"[^>]*>Retry<\/button>/);
    expect(readFileSync('components/instrument-economics-evidence-forms.tsx', 'utf8')).not.toContain('sourceLines');
  });
  it('shows a previous customer in installation options and the instrument serial on placement cards', () => {
    const data: import('@/lib/instrument-economics-types').EconomicsWorkspaceData = {
      actorEmail: 'rr-management@test.local', targets: [{ ...target, instrumentSerialNumber: 'rr 1', instrumentMovedFrom: 'Lab A' }], customers: [], sourceLines: [], mappings: [], exceptions: [], leakage: [], cases: [],
      canManage: true, canApprove: false, canAct: false, generation: null, lastRebuiltAt: null, sourceImportedAt: null,
      sourceLineCount: 0, unattributedPaise: '0', reportingFrom: '2026-09-01', reportingTo: '2026-10-01',
      policy: { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48, forecastWindowMonths: 3, watchRevenuePercent: 80, criticalRevenuePercent: 50 },
      installations: [
        { id: 'rr-installation', name: 'RR analyzer', serialNumber: 'rr 1', customerName: 'Lab B', instrumentId: 'rr-instrument', modelId: 'rr-model', movedFrom: 'Lab A' },
        { id: 'new-installation', name: 'New analyzer', serialNumber: 'NEW-1', customerName: 'Lab B', movedFrom: null },
      ],
    };
    const form = renderToStaticMarkup(<CommandForm action="create_target" data={data} disabled={false} busy={false} onSubmit={async () => undefined} />);
    expect(form).toContain('RR analyzer · rr 1 · Lab B · moved from Lab A');
    expect(form).toContain('New analyzer · NEW-1 · Lab B</option>');
    expect(form.match(/<option value=""[^>]*>None<\/option>/g)).toHaveLength(1);
    const card = renderToStaticMarkup(<EconomicTargetCard target={data.targets[0]} />);
    expect(card).toContain('Instrument SN rr 1 · placed here since 1 Jan 2026 · previously at Lab A');
  });
  it('keeps cumulative financial totals separate from a zero-sale selected month and upfront billing', () => {
    const recorded = { ...target, salesFrom: '2026-07-23', capitalPaise: '62500000', instrumentBillingPaise: '40000000', netInvestmentPaise: '22500000', recoveryPaise: '69853706', outstandingPaise: '0', revenuePaise: '0', knownGpPaise: '0', reagentLifetime: { salesPaise: '45266952', knownGpPaise: '29853706', lines: 35, missingCostLines: 0 } };
    const html = renderToStaticMarkup(<CumulativeFinancialBreakdown target={recorded} />);
    expect(html).toContain('₹4,52,669.52'); expect(html).toContain('₹2,98,537.06'); expect(html).toContain('₹6,98,537.06'); expect(html).toContain('₹73,537.06');
    expect(html).toContain('Recovered investment'); expect(html).toContain('Total including instrument billing'); expect(html).toContain('Cumulative since 23 Jul 2026');
    expect(html).not.toContain('Attributed revenue'); expect(html).not.toContain('Known GP</dt>');
    const withContribution = renderToStaticMarkup(<CumulativeFinancialBreakdown target={{ ...recorded, recoveryPaise: '70853706' }} />);
    expect(withContribution).toContain('₹3,08,537.06'); expect(withContribution).toContain('₹2,98,537.06');
  });
  it('never replaces unavailable lifetime evidence or wholly missing purchase cost with a monthly zero', () => {
    const noEvidence = renderToStaticMarkup(<CumulativeFinancialBreakdown target={{ ...target, revenuePaise: '0', knownGpPaise: '0' }} />);
    expect(noEvidence).toContain('Lifetime evidence unavailable'); expect(noEvidence.match(/Unavailable/g)?.length).toBeGreaterThanOrEqual(2);
    const lifetime = { salesPaise: '10000', knownGpPaise: '0', lines: 2, missingCostLines: 2 };
    const unknown = renderToStaticMarkup(<CumulativeFinancialBreakdown target={target} lifetime={lifetime} />);
    expect(unknown).toContain('2 lines without purchase cost'); expect(unknown).toContain('Unavailable');
    const partial = renderToStaticMarkup(<CumulativeFinancialBreakdown target={target} lifetime={{ ...lifetime, knownGpPaise: '1000', missingCostLines: 1 }} />);
    expect(partial).toContain('Partial · 1 line without purchase cost'); expect(partial).toContain('₹10.00');
    const missingDate = renderToStaticMarkup(<CumulativeFinancialBreakdown target={{ ...target, salesFrom: null }} lifetime={lifetime} />);
    expect(missingDate).toContain('Instrument sale date needs review');
  });
  it('explains connector import problems and preserves unknown messages', () => {
    expect(importProblemText('Canonical customer GUID unavailable in the master export.')).toBe("The party ledger on this invoice wasn't found in Tally's customer list.");
    expect(importProblemText('Quantity/base-unit evidence unavailable.')).toBe('A line has no quantity or unit.');
    expect(importProblemText('Incomplete voucher identity, lines or net economic values')).toBe('Tally sent this document without complete lines or verified amounts.');
    expect(importProblemText('A new connector problem')).toBe('A new connector problem');
  });
  it('identifies rejected invoices and falls back for absent voucher evidence', () => {
    const row = { sourceId: 'internal-voucher-12345678', productId: '', date: '2026-10-11', netSalesPaise: '0', status: 'import_rejected', reason: 'Incomplete voucher identity, lines or net economic values' };
    const html = renderToStaticMarkup(<ImportProblemItem row={{ ...row, voucherNumber: '6466', voucherType: 'Sales', voucherDate: '2026-10-10', detail: 'Quantity/base-unit evidence unavailable.' }} />);
    expect(html).toContain('Sales invoice 6466 · 10 Oct 2026');
    expect(html).toContain('A line has no quantity or unit.');
    expect(html).toContain('title="internal-voucher-12345678"');
    expect(html).toContain('Tally reference …12345678');
    const fallback = renderToStaticMarkup(<ImportProblemItem row={row} />);
    expect(fallback).toContain('Tally document · Date unavailable');
    expect(fallback).toContain('Tally sent this document without complete lines or verified amounts.');
    expect(renderToStaticMarkup(<ImportProblemItem row={{ ...row, voucherType: 'Debit Note', voucherNumber: '1', voucherDate: '' }} />)).toContain('Debit Note 1 · Date unavailable');
    expect(fallback).not.toContain('11 Oct 2026');
    expect(renderToStaticMarkup(<ImportProblemItem row={{ ...row, voucherType: 'Sales' }} />)).toContain('Tally document · Date unavailable');
  });
  it('uses semantic tokens instead of raw palette classes', () => {
    const source = readFileSync('components/instrument-economics-workspace.tsx', 'utf8');
    expect(source).not.toMatch(/(emerald|amber|red|blue|slate)-\d{2,3}/);
  });
  it('keeps capital-entry preview exact at paise boundaries and above number precision', () => {
    expect(capitalPreviewPaise('100000.01')).toBe(BigInt('10000001'));
    expect(capitalPreviewPaise('90071992547409.93')).toBe(BigInt('9007199254740993'));
    expect(capitalPreviewPaise(' -0.01 ')).toBe(BigInt(-1));
    expect(capitalPreviewPaise('+1.5')).toBe(BigInt(150));
    for (const input of ['', '1.001', '1e3', 'invalid']) expect(capitalPreviewPaise(input)).toBe(BigInt(0));
  });
  it('formats automatic approval notices and falls back for absent or invalid payback', () => {
    expect(economicCommandNotice({ autoApproved: { paybackMonths: '23.456', attractiveMonths: 24 } })).toBe('Saved. Approved automatically: payback 23.5 months (within 24).');
    expect(economicCommandNotice({ autoApproved: { paybackMonths: 24, attractiveMonths: 24 } })).toBe('Saved. Approved automatically: payback 24.0 months (within 24).');
    expect(economicCommandNotice({})).toBe('Saved. Workspace refreshed with the latest records.');
    expect(economicCommandNotice({ autoApproved: { paybackMonths: 'x', attractiveMonths: 24 } })).toBe('Saved. Workspace refreshed with the latest records.');
  });
  it('explains duplicate item-group mappings in plain words and passes other errors through', () => {
    expect(friendlyEconomicError('duplicate key value violates unique constraint "stockflow_economic_group_mapping_identity"')).toMatch(/^This item group is already included for this instrument/);
    expect(friendlyEconomicError('Target changed; refresh')).toBe('Target changed; refresh');
    expect(friendlyEconomicError(undefined)).toBeUndefined();
  });
  it('offers the policy action only to administrators', () => {
    const management = renderToStaticMarkup(<EconomicActionOptions data={{ canAdministrator: false }} />);
    expect(management).not.toContain('value="set_policy"');
    expect(management).toContain('value="set_expectation"');
    const administrator = renderToStaticMarkup(<EconomicActionOptions data={{ canAdministrator: true }} />);
    expect(administrator).toContain('<option value="set_policy">Set policy version</option>');
  });
  it('gates capital increases using approved GP and exact paise at the review boundary', () => {
    const approved = { ...target, capitalPaise: '30000000', instrumentBillingPaise: '0', investmentReview: { status: 'within_limit' as const, expectedMonthlyGpPaise: '1000000', expectedPaybackMonths: 30, netInvestmentPaise: '30000000', expectationId: 'original', policyId: 'policy', reviewMonths: 36, exceptionMonths: 48 } };
    expect(capitalBeyondManagementReview(approved, BigInt(6000000), 36)).toBe(false);
    expect(capitalBeyondManagementReview(approved, BigInt(6000001), 36)).toBe(true);
    expect(capitalBeyondManagementReview(approved, BigInt(-1), 36)).toBe(false);
    expect(capitalBeyondManagementReview({ ...approved, approval: 'proposed' }, BigInt(10000000), 36)).toBe(false);
    expect(capitalBeyondManagementReview({ ...approved, instrumentBillingPaise: '40000000' }, BigInt(40000000), 36)).toBe(false);
    expect(capitalBeyondManagementReview({ ...approved, expectation: { ...target.expectation!, monthlyGpPaise: '9000000' } }, BigInt(6000001), 36)).toBe(true);
  });
  it('requires administrator permission beyond the review band while leaving rejection available', () => {
    const proposal = { ...target, approval: 'proposed' as const, approvalPreview: { status: 'director_exception_required' as const, capitalPaise: '40000000', instrumentBillingPaise: '0', netInvestmentPaise: '40000000', expectedMonthlyGpPaise: '1000000', expectedPaybackMonths: 40, expectationId: 'start', expectationEffectiveFrom: '2026-01-01', policyId: 'policy-1', reviewMonths: 36, exceptionMonths: 48 } };
    const data = { generation: 'run-1', canApprove: true } as import('@/lib/instrument-economics-types').EconomicsWorkspaceData;
    const management = renderToStaticMarkup(<ProposedTargetReview target={proposal} data={data} disabled={false} onSubmit={() => undefined} />);
    expect(management).toContain('Needs an Administrator to approve (payback over 36 months).');
    expect(management).not.toContain('name="directorException"');
    expect(management).toContain('<option value="approved" disabled="">Approve</option>');
    expect(management).toContain('<option value="rejected">Reject</option>');
    const admin = renderToStaticMarkup(<ProposedTargetReview target={proposal} data={{ ...data, canAdministrator: true }} disabled={false} onSubmit={() => undefined} />);
    expect(admin).toContain('Administrator approval: I confirm this payback beyond the review band');
    expect(admin).toContain('name="directorException"');
    expect(admin).not.toContain('Needs an Administrator');
    const within = renderToStaticMarkup(<ProposedTargetReview target={{ ...proposal, approvalPreview: { ...proposal.approvalPreview, status: 'within_limit', expectedPaybackMonths: 36 } }} data={data} disabled={false} onSubmit={() => undefined} />);
    expect(within).toContain('<option value="approved">Approve</option>');
    expect(within).not.toContain('name="directorException"');
  });
  it('shows investment and recovery without an expected sales or GP target', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, expectation: null, capitalPaise: '62500000', instrumentBillingPaise: '40000000', netInvestmentPaise: '22500000', recoveryPaise: '45000000', outstandingPaise: '17500000' }} />);
    expect(html).toContain('aria-label="Investment and recovery"');
    expect(html).toContain('Capital recovered');
    expect(html).toContain('₹50,000.00');
    expect(html).toContain('₹1,75,000.00');
    const advanced = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, expectation: null }} />);
    expect(advanced).toContain('Expected sales / GP: not set');
    expect(advanced).toContain('Invoice and planning details');
  });
  it('does not present a proposal awaiting attribution as zero reagent sales or GP', () => {
    const proposed: EconomicTarget = { ...target, approval: 'proposed', health: 'proposed', revenuePaise: '0', knownGpPaise: '0', itemBreakdown: [] };
    const card = renderToStaticMarkup(<EconomicTargetCard target={proposed} />);
    expect(card).toContain('Pending approval');
    expect(card).toContain('Waiting for approval.');
    const breakdown = renderToStaticMarkup(<ItemGpBreakdown target={proposed} reportingFrom="2026-09-01" reportingTo="2026-10-01" />);
    expect(breakdown).toContain('Reagent sales and GP are pending approval.');
    expect(breakdown).not.toContain('₹0.00');
    expect(breakdown).not.toContain('No attributed reagent items were billed');
    expect(breakdown).not.toContain('Unique billed items');
  });
  it('distinguishes an unavailable item summary from a verified empty reporting month', () => {
    const props = { reportingFrom: '2026-09-01', reportingTo: '2026-10-01' };
    const unavailable = renderToStaticMarkup(<ItemGpBreakdown target={target} {...props} />);
    expect(unavailable).toContain('Refresh to load the item breakdown.');
    expect(unavailable).not.toContain('Unique billed items');
    const empty = renderToStaticMarkup(<ItemGpBreakdown target={{ ...target, revenuePaise: '0', knownGpPaise: '0', itemBreakdown: [] }} {...props} />);
    expect(empty).toContain('No attributed reagent items were billed in this reporting month.');
    expect(empty).toContain('Unique billed items');
    expect(empty).toContain(reportingPeriodLabel('2026-09-01', '2026-10-01'));
  });

  it('keeps different units separate while counting a canonical item once and retaining unavailable costs', () => {
    const html = renderToStaticMarkup(<ItemGpBreakdown target={{ ...target, itemBreakdown: [
      { productId: 'same-guid', productName: 'Reagent', unit: 'pack', quantity: '0.000001', revenuePaise: '9007199254740993', knownCostPaise: null, knownGpPaise: null, sourceLines: 1, missingCostLines: 1 },
      { productId: 'same-guid', productName: 'Reagent', unit: 'kit', quantity: '-1.000000', revenuePaise: '-100', knownCostPaise: '0', knownGpPaise: '-100', sourceLines: 1, missingCostLines: 0 },
    ] }} reportingFrom="2026-09-01" reportingTo="2026-10-01" />);
    expect(html).toMatch(/Unique billed items<\/dt><dd[^>]*>1<\/dd>/);
    expect(html).toContain('0.000001'); expect(html).toContain('-1');
    expect(html).toContain('₹9,00,71,99,25,47,409.93');
    expect(html).toContain('Unavailable · 1 line missing cost');
    expect(html).toContain('Known cost and GP include verified lines only.');
    expect(html).toContain('−₹1.00'); expect(html).toContain('text-sf-danger');
  });

  it.each([
    ['missing_baseline', 'Placement-start baseline required'], ['positive_gp_required', 'Positive expected GP required'],
    ['evidence_incomplete', 'Instrument evidence review required'], ['not_applicable', 'Placement cannot be approved'],
  ] as const)('explains the %s proposal blocker without inventing expected payback', (status, label) => {
    const preview = { status, capitalPaise: '55000000', instrumentBillingPaise: '0', netInvestmentPaise: '55000000', expectedMonthlyGpPaise: null, expectedPaybackMonths: null, expectationId: null, expectationEffectiveFrom: null, policyId: 'policy-1', reviewMonths: 36, exceptionMonths: 48 };
    const html = renderToStaticMarkup(<EconomicApprovalPreview target={{ ...target, approvalPreview: preview }} />);
    expect(html).toContain(label); expect(html).toContain('Unavailable'); expect(html).not.toContain('0 months');
  });
  it('explains that verified actual recovery works without an expected target', () => {
    const preview = { status: 'actuals_only' as const, capitalPaise: '62500000', instrumentBillingPaise: '40000000', netInvestmentPaise: '22500000', expectedMonthlyGpPaise: null, expectedPaybackMonths: null, expectationId: null, expectationEffectiveFrom: null, policyId: 'policy-1', reviewMonths: 36, exceptionMonths: 48 };
    const approval = renderToStaticMarkup(<EconomicApprovalPreview target={{ ...target, approvalPreview: preview }} />);
    expect(approval).toContain('Ready for actual tracking');
    expect(approval).toContain('Expected sales and GP are optional');
    const review = { status: 'planning_not_set' as const, expectedPaybackMonths: null, expectationId: null, policyId: 'policy-1', expectedMonthlyGpPaise: null, netInvestmentPaise: '22500000', reviewMonths: 36, exceptionMonths: 48 };
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, approval: 'approved', investmentReview: review } as EconomicTarget} />)).toContain('Actual verified reagent GP still recovers the investment');
  });
  it('keeps tiny proposal threshold breaches visible and never falls back to a reporting-month baseline', () => {
    const preview = { status: 'director_exception_required' as const, capitalPaise: '64800001', instrumentBillingPaise: '0', netInvestmentPaise: '64800001', expectedMonthlyGpPaise: '1800000', expectedPaybackMonths: 36.000000555, expectationId: 'start', expectationEffectiveFrom: '2026-01-01', policyId: 'policy-1', reviewMonths: 36, exceptionMonths: 48 };
    const html = renderToStaticMarkup(<EconomicApprovalPreview target={{ ...target, approvalPreview: preview }} />);
    expect(html).toContain('Over 36 months'); expect(html).toContain('Approval baseline from 1 Jan 2026.'); expect(html).not.toContain('2026-04-01');
    expect(renderToStaticMarkup(<EconomicApprovalPreview target={{ ...target, approvalPreview: { ...preview, status: 'limit_exceeded', expectedPaybackMonths: 48.0000001 } }} />)).toContain('Over 48 months');
    expect(renderToStaticMarkup(<EconomicApprovalPreview target={target} />)).toContain('Refresh to load the financial approval preview.');
  });
  it.each([
    ['healthy', 'Healthy', 'text-sf-success'], ['watch', 'Watch', 'text-sf-warning'], ['critical', 'Critical', 'text-sf-danger'],
    ['data_incomplete', 'Data incomplete', 'text-sf-body'], ['inactive', 'Inactive', 'text-sf-muted'], ['proposed', 'Proposed', 'text-sf-info'],
  ] as const)('shows %s with an explicit label and distinct color', (health, label, color) => {
    const html = renderToStaticMarkup(<EconomicHealthBadge health={health} />);
    expect(html).toContain(label); expect(html).toContain(color); expect(html).toContain('<svg');
  });

  it('renders only API-provided target values and formats paise without floating point', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={target} />);
    expect(html).toContain('₹12,505.00'); expect(html).toContain('₹5,900.50'); expect(html).toContain('₹10,754.75');
    expect(html).toContain('2 sales need purchase-cost review');
    const advanced = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={target} />);
    expect(advanced).toContain('18 months'); expect(advanced).toContain('Current expectation');
  });

  it('shows pooled recovery on the group and omits member-level capital and payback', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, pooledIn: 'group-1' }} pooledInName="Regional group" />);
    expect(html).toContain('Pooled in Regional group');
    expect(html).toContain('recovery is reported for the group');
    expect(html).not.toContain('Capital</dt>'); expect(html).not.toContain('Recovery</dt>'); expect(html).not.toContain('Forecast</dt>');
  });

  it('shows payback as not applicable for placements with no capital exposure', () => {
    const html = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, capitalPaise: '0', forecastMonths: null }} />);
    expect(html).toContain('Not applicable');
    expect(html).not.toContain('Unavailable');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, capitalPaise: '0', capitalEvidenceCurrent: false, forecastMonths: null }} />)).toContain('Evidence review required');
  });

  it('distinguishes recorded recovery from an unavailable forward forecast', () => {
    const recovered = { ...target, outstandingPaise: '0', recoveryPaise: target.capitalPaise, missingCostLines: 0, forecastMonths: null };
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={recovered} />)).toContain('Recorded recovery complete');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...recovered, instrumentBillingCurrent: false }} />)).toContain('Evidence review required');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...recovered, capitalEvidenceCurrent: false }} />)).toContain('Evidence review required');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...recovered, missingCostLines: 1 }} />)).not.toContain('Recorded recovery complete');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...recovered, health: 'data_incomplete' }} />)).not.toContain('Recorded recovery complete');
  });
  it('retains over-recovery as a visible surplus rather than losing it at zero outstanding', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, capitalPaise: '55000000', recoveryPaise: '57000025', outstandingPaise: '0', missingCostLines: 0 }} />);
    expect(html).toContain('Surplus above investment');
    expect(html).toContain('₹20,000.25');
    expect(html).toContain('Recovered ₹5,70,000.25 against ₹5,50,000.00');
    expect(renderToStaticMarkup(<EconomicTargetCard target={target} />)).not.toContain('Surplus above investment');
  });
  it('leads with period and lifetime reagent GP before investment recovery', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, salesFrom: '2026-07-23' }} period="September 2026" lifetime={{ salesPaise: '15000', knownGpPaise: '12000', lines: 3, missingCostLines: 0 }} />);
    const periodIndex = html.indexOf('Reagent GP · September 2026');
    const lifetimeIndex = html.indexOf('Reagent GP since 23 Jul 2026');
    const recoveryIndex = html.indexOf('recovered of');
    expect(periodIndex).toBeGreaterThanOrEqual(0);
    expect(lifetimeIndex).toBeGreaterThan(periodIndex);
    expect(recoveryIndex).toBeGreaterThan(lifetimeIndex);
    expect(html).toContain('Reagent GP · September 2026</dt><dd class="text-lg font-extrabold text-sf-strong">₹1,750.25</dd>');
    expect(html).toContain('Reagent GP since 23 Jul 2026</dt><dd class="text-lg font-extrabold text-sf-strong">₹120.00</dd>');
    expect(html).toContain('on ₹5,900.50 sales');
    expect(html).toContain('on ₹150.00 sales · 3 invoice lines');
  });
  it('shows one pending GP metric for proposals even with lifetime figures and no sale date', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, approval: 'proposed', salesFrom: null }} period="September 2026" lifetime={{ salesPaise: '15000', knownGpPaise: '12000', lines: 3, missingCostLines: 0 }} />);
    const lead = html.match(/<dl\b[^>]*>[\s\S]*?<\/dl>/)?.[0] ?? '';
    expect(lead.match(/<dt\b/g)).toHaveLength(1);
    expect(lead).toContain('Reagent GP · September 2026</dt><dd class="text-lg font-extrabold text-sf-strong">Pending approval</dd>');
    expect(lead).toContain('<p class="text-xs text-sf-muted">Pending approval</p>');
    expect(lead).not.toContain('₹');
  });
  it.each([undefined, { salesPaise: '15000', knownGpPaise: '12000', lines: 3, missingCostLines: 0 }])('keeps period GP available and since-sale GP unavailable without a sale date (lifetime=%s)', lifetime => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, salesFrom: null }} period="September 2026" lifetime={lifetime} />);
    const lead = html.match(/<dl\b[^>]*>[\s\S]*?<\/dl>/)?.[0] ?? '';
    expect(lead).toContain('Reagent GP · September 2026</dt><dd class="text-lg font-extrabold text-sf-strong">₹1,750.25</dd>');
    expect(lead).toContain('on ₹5,900.50 sales · 2 sales need purchase-cost review');
    expect(lead).toContain('Reagent GP since sale</dt><dd class="text-lg font-extrabold text-sf-subtle">Unavailable</dd>');
    expect(lead.match(/Instrument sale date needs review/g)).toHaveLength(1);
  });
  it('shows period GP and sales with purchase review when lifetime is not loaded', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={target} />);
    expect(html).toContain('Reagent GP · This month</dt><dd class="text-lg font-extrabold text-sf-strong">₹1,750.25</dd>');
    expect(html).toContain('on ₹5,900.50 sales · 2 sales need purchase-cost review');
    expect(html).not.toContain('Reagent GP since');
  });
  it('keeps wholly uncosted lifetime GP unavailable and preserves its sales amount', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={target} lifetime={{ salesPaise: '15000', knownGpPaise: '0', lines: 1, missingCostLines: 1 }} />);
    expect(html).toContain('Reagent GP since 1 Jan 2026</dt><dd class="text-lg font-extrabold text-sf-subtle">Unavailable</dd>');
    expect(html).toContain('on ₹150.00 sales · 1 invoice line · 1 without purchase cost');
    expect(html).not.toContain('Partial');
  });
  it('shows reagent sales since installation, excludes instrument billing and points missing purchases to To do', () => {
    const line = { id: 'r1', sourceLineId: 's1', targetId: 'target-1', status: 'verified', reason: 'Automatic Tally purchase cost', shareBasisPoints: 10000, quantity: '2', revenuePaise: '458000', costPaise: '0', gpPaise: '458000', date: '2026-07-25', voucherId: 'v1', revision: '1', productId: 'p1', productName: 'Albumin', unit: 'qty', costEvidence: null };
    const lifetime = reagentLifetime('target-1', [line, { ...line, id: 'r2', sourceLineId: 's2', costPaise: null, gpPaise: null, status: 'cost_unavailable', revenuePaise: '586000' }, { ...line, id: 'r3', sourceLineId: 's3', status: 'instrument_billing', revenuePaise: '40000000', costPaise: null, gpPaise: null }, { ...line, id: 'r4', targetId: 'other' }]);
    expect(lifetime).toEqual({ salesPaise: '1044000', knownGpPaise: '458000', lines: 2, missingCostLines: 1 });
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, effectiveFrom: '2026-07-23' }} lifetime={lifetime} onReviewCosts={() => undefined} />);
    expect(html).toContain('on ₹10,440.00 sales · 2 invoice lines'); expect(html).toContain('₹10,440.00');
    expect(html).toContain('Partial · 1 without purchase cost'); expect(html).toContain('1 sale needs purchase-cost review · See To do');
    expect(html).not.toContain('Invoice and planning details'); expect(html).not.toContain('Investment review required');
  });
  it('labels a whole reporting month in plain words', () => {
    expect(reportingPeriodLabel('2026-09-01', '2026-10-01')).toBe('September 2026');
    expect(reportingPeriodLabel('2026-09-10', '2026-09-20')).toBe('10 Sept 2026 to 19 Sept 2026');
  });
  it('labels lifetime reagent totals from the linked instrument sale date rather than installation', () => {
    const sold = { ...target, effectiveFrom: '2026-07-30', salesFrom: '2026-07-23' };
    const html = renderToStaticMarkup(<EconomicTargetCard target={sold} lifetime={{ salesPaise: '15000', knownGpPaise: '12000', lines: 3, missingCostLines: 0 }} />);
    expect(html).toContain('on ₹150.00 sales · 3 invoice lines');
    expect(html).toContain('Reagent GP since 23 Jul 2026');
    expect(html).not.toContain('Reagent GP since 30 Jul 2026');
  });
  it('does not substitute installation when linked instrument sale-date evidence is unavailable', () => {
    const html = renderToStaticMarkup(<EconomicTargetCard target={{ ...target, salesFrom: null }} lifetime={{ salesPaise: '0', knownGpPaise: '0', lines: 0, missingCostLines: 0 }} />);
    expect(html).toContain('Instrument sale date needs review');
    expect(html).not.toContain('Reagent GP since 1 Jan 2026');
  });
  it('links back to the workspace', () => {
    const html = renderToStaticMarkup(<InstrumentEconomicsWorkspace />);
    expect(html).toContain('href="/"'); expect(html).toContain('Back to workspace');
    const embedded = renderToStaticMarkup(<InstrumentEconomicsWorkspace embedded />);
    expect(embedded).not.toContain('Back to workspace');
  });
  it('shows source-driven investment review warnings separately from actual recovery forecast', () => {
    const investmentReview = { status: 'review_required', expectedPaybackMonths: 40, expectationId: 'approval-baseline', policyId: 'policy-1', expectedMonthlyGpPaise: '1000000', netInvestmentPaise: '40000000', reviewMonths: 36, exceptionMonths: 48 };
    const html = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, investmentReview } as EconomicTarget} />);
    expect(html).toContain('Investment review required');
    expect(html).toContain('40 months');
    expect(html).toContain('border-sf-warning-line');
    expect(html).toContain('Actual GP forecast');
    expect(html).not.toContain('Unapproved');
    const limit = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, investmentReview: { ...investmentReview, status: 'limit_exceeded', expectedPaybackMonths: 55 } } as EconomicTarget} />);
    expect(limit).toContain('Investment payback limit exceeded');
    expect(limit).toContain('border-sf-danger-line');
    expect(limit).toContain('55 months');
    expect(limit).not.toContain('Forecast</dt>55 months');
  });
  it('does not duplicate investment warnings for pooled members or invent expected payback with missing evidence', () => {
    const investmentReview = { status: 'evidence_incomplete', expectedPaybackMonths: null, expectationId: null, policyId: 'policy-1', expectedMonthlyGpPaise: null, netInvestmentPaise: '40000000', reviewMonths: 36, exceptionMonths: 48 };
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, investmentReview } as EconomicTarget} />)).toContain('Investment evidence review required');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, investmentReview, pooledIn: 'group-1' } as EconomicTarget} />)).not.toContain('Investment evidence review required');
  });
  it('keeps a small threshold breach visible when displayed month rounding reaches the threshold', () => {
    const investmentReview = { status: 'review_required', expectedPaybackMonths: 36, expectationId: 'approval-baseline', policyId: 'policy-1', expectedMonthlyGpPaise: '1800000', netInvestmentPaise: '64800001', reviewMonths: 36, exceptionMonths: 48 };
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, investmentReview } as EconomicTarget} />)).toContain('Expected investment payback: Over 36 months');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, investmentReview: { ...investmentReview, status: 'limit_exceeded', expectedPaybackMonths: 48 } } as EconomicTarget} />)).toContain('Expected investment payback: Over 48 months');
  });
  it('explains slow actual payback even when expected investment remains within limits', () => {
    const investmentReview = { status: 'within_limit', expectedPaybackMonths: 30.56, expectationId: 'approval-baseline', policyId: 'policy-1', expectedMonthlyGpPaise: '1800000', netInvestmentPaise: '55000000', reviewMonths: 36, exceptionMonths: 48 };
    const forecastReview = { status: 'review_required', policyId: 'policy-1', reviewMonths: 36, exceptionMonths: 48 };
    const html = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, health: 'watch', forecastMonths: 43, investmentReview, forecastReview } as EconomicTarget} />);
    expect(html).toContain('Actual recovery forecast needs review');
    expect(html).toContain('43 months');
    expect(html).toContain('Investment within review limit');
    expect(html).toContain('verified trailing reagent GP');
    const critical = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, forecastMonths: 109, forecastReview: { ...forecastReview, status: 'limit_exceeded' } } as EconomicTarget} />);
    expect(critical).toContain('Actual recovery forecast exceeds limit');
    expect(critical).toContain('border-sf-danger-line');
    const stalled = renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, health: 'critical', missingCostLines: 0, forecastMonths: null, forecastReview: { ...forecastReview, status: 'non_positive_gp' } } as EconomicTarget} />);
    expect(stalled).toContain('Actual GP does not support recovery');
    expect(stalled).toContain('Actual recovery forecast: Unavailable');
    expect(stalled).toContain('GP is zero or negative while investment remains outstanding');
    expect(stalled).not.toContain('Infinity');
    expect(renderToStaticMarkup(<EconomicTargetAdvancedDetails target={{ ...target, forecastReview, pooledIn: 'group-1' } as EconomicTarget} />)).not.toContain('Actual recovery forecast needs review');
  });
});

it('renders exact monthly GP values and incomplete trend bars accessibly', () => {
  const html = renderToStaticMarkup(<MonthlyGpTrend target={{ ...target, monthlyGp: [
    { month: '2026-08', gpPaise: '9007199254740993', complete: true },
    { month: '2026-09', gpPaise: '-100', complete: false },
  ] }} />);
  expect(html).toContain('2026-08: ₹9,00,71,99,25,47,409.93; 2026-09: −₹1 (incomplete)');
  expect(html).toContain('bg-sf-danger opacity-50');
  expect(renderToStaticMarkup(<MonthlyGpTrend target={target} />)).toContain('No data yet');
});

 it('keeps company reconciliation out of instrument history and hides empty histories', () => {
  const data = { targets: [target], sourceLineCount: 42, unattributedPaise: '100', sourceImportedAt: null,
    ledger: [{ id: 'event', target_id: target.id, kind: 'capital', amount_paise: '100', effective_date: '2026-01-01', reason: 'Purchase' }],
    reportingSummary: { netSalesPaise: '100', attributedSalesPaise: '0', unattributedSalesPaise: '100', excludedSalesPaise: '0', verifiedCostPaise: '0', knownGpPaise: '0', missingCostSalesPaise: '0', missingCostLines: 0 },
  } as unknown as EconomicsWorkspaceData;
  const history = renderToStaticMarkup(<EvidenceHistory data={data} />);
  expect(history).toContain('History');
  expect(history).toContain('Money history (1)');
  expect(history).toContain('Purchase');
  for (const text of ['Tally lines imported', 'Monthly sales reconciliation', 'latest 500', 'Readable source', 'Usage observations (0)', 'Instrument selling invoices (0)']) expect(history).not.toContain(text);
  expect(renderToStaticMarkup(<EvidenceHistory data={{ ...data, ledger: [] }} />)).toBe('');
  const company = renderToStaticMarkup(<CompanyEvidence data={data} />);
  expect(company).toContain('Tally lines imported');
  expect(company).toContain('42');
  expect(company).toContain('Sales not linked to an instrument');
  expect(company).toContain('Last Tally import');
  expect(company).toContain('Monthly sales reconciliation');
  expect(company).not.toContain('Instruments tracked');
  expect(company).not.toContain('Money history');
 });

it('lets users expand long group membership histories', () => {
  const data = { targets: [target], groupMemberships: Array.from({ length: 11 }, (_, index) => ({
    id: 'membership-' + index, groupId: target.id, placementId: 'placement-' + index, effectiveFrom: '2026-01-01', effectiveTo: null,
  })) } as unknown as EconomicsWorkspaceData;
  const history = hookComponent(() => EvidenceHistory({ data }));
  expect(renderToStaticMarkup(history.render())).not.toContain('includes placement-10');
  findElement(history.render(), element => element.type === 'button')!.props.onClick();
  expect(renderToStaticMarkup(history.render())).toContain('includes placement-10');
});

it.each([true, false])('renders profit, middle loss and latest fall with matching colours (complete=%s)', complete => {
  const html = renderToStaticMarkup(<MonthlyGpTrend target={{ ...target, monthlyGp: [
    { month: '2026-06', gpPaise: '10000', complete },
    { month: '2026-07', gpPaise: '-5000', complete },
    { month: '2026-08', gpPaise: '8000', complete },
    { month: '2026-09', gpPaise: '4000', complete },
  ] }} />);
  const bars = html.match(/<span[^>]*>/g) ?? [];
  expect(bars).toHaveLength(4);
  ['bg-sf-success', 'bg-sf-danger', 'bg-sf-success', 'bg-sf-warning'].forEach((colour, index) => {
    expect(bars[index]).toContain(colour);
    expect(bars[index].includes('opacity-50')).toBe(!complete);
  });
  expect(bars[1]).toContain('title="2026-07: −₹50"');
  expect(html).toContain('2026-07: −₹50');
});
