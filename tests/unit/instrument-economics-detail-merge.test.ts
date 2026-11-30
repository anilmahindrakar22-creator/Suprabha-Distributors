import { describe, expect, it } from 'vitest';
import { mergeDetail } from '../../lib/instrument-economics-detail-merge';
import type { EconomicItemBreakdown, EconomicTarget, EconomicsWorkspaceData } from '../../lib/instrument-economics-types';

const item: EconomicItemBreakdown = {
  productId: 'reagent', productName: 'Reagent', unit: 'pack', quantity: '-1.5',
  revenuePaise: '-10001', knownCostPaise: null, knownGpPaise: null, sourceLines: 2, missingCostLines: 1,
};
const target = (id: string): EconomicTarget => ({
  id, kind: 'placement', name: id, companyId: 'company', customerId: 'customer', customerName: 'Lab',
  customerSourceId: 'lab', siteId: 'site', modelId: 'model', installationId: null,
  effectiveFrom: '2026-01-01', effectiveTo: null, approval: 'approved', version: 2,
  capitalPaise: '9007199254740993', revenuePaise: '-10001', knownGpPaise: '0', missingCostLines: 1,
  attributedLines: 2, recoveryPaise: '0', outstandingPaise: '9007199254740993', health: 'data_incomplete',
  forecastMonths: null, expectation: null, itemBreakdown: [],
});
function fixture(): { summary: EconomicsWorkspaceData; detail: EconomicsWorkspaceData } {
  const summary: EconomicsWorkspaceData = {
    readView: 'summary', actorEmail: 'manager@example.com', generation: 'run-1', targets: [target('b'), target('a')],
    mappings: [], exceptions: [], leakage: [], cases: [], installations: [], customers: [],
    canManage: true, canApprove: true, canAct: true, lastRebuiltAt: null, sourceImportedAt: null,
    sourceLineCount: 2, unattributedPaise: '0', reportingFrom: '2026-10-01', reportingTo: '2026-11-01',
    policy: { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48, forecastWindowMonths: 3, watchRevenuePercent: 80, criticalRevenuePercent: 50 },
  };
  return { summary, detail: { ...summary, readView: 'detail', targets: [], todoCount: 7,
    ledger: [{ amount_paise: '-10001' }], targetExtras: [{ id: 'a', itemBreakdown: [item] }, { id: 'b', itemBreakdown: [] }] } };
}

describe('mergeDetail', () => {
  it('preserves summary figures and detail sections, attaches exact item values, and does not mutate inputs', () => {
    const { summary, detail } = fixture();
    const before = structuredClone({ summary, detail });
    const merged = mergeDetail(summary, detail)!;
    expect(merged).toEqual({ ...detail, targetExtras: undefined,
      targets: [{ ...summary.targets[0], itemBreakdown: [] }, { ...summary.targets[1], itemBreakdown: [item] }] });
    expect(merged.targets[1].capitalPaise).toBe('9007199254740993');
    expect({ summary, detail }).toEqual(before);
  });
  it('follows summary order even when extras are in a different order', () => {
    const { summary, detail } = fixture();
    expect(mergeDetail(summary, detail)?.targets.map(row => row.id)).toEqual(['b', 'a']);
  });
  it('removes targetExtras entirely', () => {
    const { summary, detail } = fixture();
    expect(mergeDetail(summary, detail)).not.toHaveProperty('targetExtras');
  });
  it.each(['detail', 'full', undefined] as const)('rejects summary view %s', readView => {
    const { summary, detail } = fixture();
    expect(mergeDetail({ ...summary, readView }, detail)).toBeNull();
  });
  it.each(['summary', 'full', undefined] as const)('rejects detail view %s', readView => {
    const { summary, detail } = fixture();
    expect(mergeDetail(summary, { ...detail, readView })).toBeNull();
  });
  it.each(['run-2', null])('rejects a different generation %s', generation => {
    const { summary, detail } = fixture();
    expect(mergeDetail(summary, { ...detail, generation })).toBeNull();
  });
  it.each(['missing', 'extra', 'different', 'absent'] as const)('rejects %s extras', change => {
    const { summary, detail } = fixture();
    if (change === 'missing') detail.targetExtras!.pop();
    if (change === 'extra') detail.targetExtras!.push({ id: 'extra', itemBreakdown: [] });
    if (change === 'different') detail.targetExtras![0].id = 'different';
    if (change === 'absent') delete detail.targetExtras;
    expect(mergeDetail(summary, detail)).toBeNull();
  });
  it('rejects full targets in a detail response', () => {
    const { summary, detail } = fixture();
    expect(mergeDetail(summary, { ...detail, targets: [target('a')] })).toBeNull();
  });
  it('accepts empty target sets and matching null generations', () => {
    const { summary, detail } = fixture();
    expect(mergeDetail({ ...summary, generation: null, targets: [] }, { ...detail, generation: null, targetExtras: [] })?.targets).toEqual([]);
  });
});
