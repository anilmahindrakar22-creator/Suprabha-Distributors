import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { EconomicTarget } from '@/lib/instrument-economics-types';
import { economicsTotals, labTotals } from '@/lib/economics-lab-totals';
import { EconomicsLabTotal } from '@/components/economics-lab-total';

const target = (overrides: Partial<EconomicTarget> = {}): EconomicTarget => ({
  id: 'instrument-1', kind: 'placement', name: 'Coag analyser', companyId: 'company-1', customerId: 'customer-1', customerName: 'Test Lab A', customerSourceId: 'source-1', siteId: 'site-1', modelId: 'model-1', installationId: null,
  effectiveFrom: '2026-01-01', effectiveTo: null, approval: 'approved', version: 1, capitalPaise: '100', revenuePaise: '0', knownGpPaise: '0', missingCostLines: 0, attributedLines: 0, recoveryPaise: '50', health: 'healthy', forecastMonths: null, expectation: null, ...overrides, outstandingPaise: overrides.outstandingPaise ?? String([BigInt(0), BigInt(overrides.netInvestmentPaise ?? overrides.capitalPaise ?? '100') - (BigInt(overrides.recoveryPaise ?? '50') - BigInt(overrides.instrumentBillingPaise ?? '0'))].reduce((a, b) => a > b ? a : b)),
});

describe('lab totals', () => {
  it('rolls up a three instrument lab and removes the customer suffix from names', () => {
    const result = labTotals([
      target({ id: 'ca', name: 'Coag analyser · Test Lab A', capitalPaise: '45000000', recoveryPaise: '33333334', reagentLifetime: { salesPaise: '0', knownGpPaise: '0', lines: 0, missingCostLines: 0 } }),
      target({ id: 'xn', name: 'Haematology analyser · Test Lab A', capitalPaise: '69000000', recoveryPaise: '1216983' }),
      target({ id: 'sys', name: 'Biochemistry analyser · Test Lab A', capitalPaise: '62500000', recoveryPaise: '12184951' }),
    ], '2026-11-17');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ capitalPaise: BigInt(176500000), recoveryPaise: BigInt(46735268), outstandingPaise: BigInt(129764732), surplusPaise: BigInt(0) });
    expect(result[0].members.map(member => member.id)).toEqual(['ca', 'sys', 'xn']);
    expect(result[0].members[0]).toMatchObject({ name: 'Coag analyser', noReagentSales: true });
  });

  it('omits a lab with only one approved instrument', () => {
    expect(labTotals([target(), target({ id: 'proposed', approval: 'proposed' })], '2026-11-17')).toEqual([]);
  });

  it('counts pooled recovery once through its group', () => {
    const rows = [target({ id: 'p1', pooledIn: 'group-1', recoveryPaise: '100' }), target({ id: 'p2', pooledIn: 'group-1', recoveryPaise: '200' }), target({ id: 'group-1', kind: 'group', recoveryPaise: '300' }), target({ id: 'other', name: 'Haematology analyser', recoveryPaise: '100' })];
    const result = labTotals(rows, '2026-11-17');
    expect(result[0].members.map(member => member.id)).toEqual(['group-1', 'other']);
    expect(result[0].recoveryPaise).toBe(BigInt(200));
  });

  it('reports surplus above investment', () => {
    const result = labTotals([target({ id: 'a', capitalPaise: '100', recoveryPaise: '300' }), target({ id: 'b', capitalPaise: '100', recoveryPaise: '200' })], '2026-11-17')[0];
    expect(result).toMatchObject({ outstandingPaise: BigInt(0), surplusPaise: BigInt(300) });
  });

  it('drops a lab with an unparsable member amount', () => {
    expect(labTotals([target(), target({ id: 'bad', capitalPaise: '1.5', outstandingPaise: '50' })], '2026-11-17')).toEqual([]);
  });

  it('renders the lab card and money values', () => {
    const lab = labTotals([target({ id: 'a', name: 'Coag analyser', capitalPaise: '45000000', recoveryPaise: '33333334', reagentLifetime: { salesPaise: '0', knownGpPaise: '0', lines: 0, missingCostLines: 0 } }), target({ id: 'b', name: 'Haematology analyser', capitalPaise: '69000000', recoveryPaise: '1216983' })], '2026-11-17')[0];
    const html = renderToStaticMarkup(<EconomicsLabTotal lab={lab} forecastWindowMonths={3} />);
    expect(html).toContain('aria-label="Lab total"');
    expect(html).toContain('Invested');
    expect(html).toContain('₹11,40,000.00');
    expect(html).toContain('₹3,45,503.17');
    expect(html).toContain('No reagent sales linked yet');
  });
});

describe('netting within each lab', () => {
  it('nets within a lab, including billing and exact large paise', () => {
    const rows = [target({ id: 'surplus', capitalPaise: '10000', recoveryPaise: '30000', instrumentBillingPaise: '2000', netInvestmentPaise: '8000', outstandingPaise: '0' }), target({ id: 'owing', capitalPaise: '90071992547409931', recoveryPaise: '31', outstandingPaise: '90071992547409900' })];
    for (const total of [economicsTotals(rows), labTotals(rows, '2026-11-17')[0]]) {
      expect(total.recoveryPaise).toBe(BigInt(28031));
      expect(total.outstandingPaise).toBe(BigInt('90071992547389900'));
      expect(total.surplusPaise).toBe(BigInt(0));
      expect(total.recoveryPaise + total.outstandingPaise).toBe(total.capitalPaise);
    }
  });
  it('floors negative recovery and derives outstanding from investment', () => {
    const total = economicsTotals([target({ recoveryPaise: '-50', outstandingPaise: '100' })]);
    expect(total.recoveryPaise).toBe(BigInt(0));
    expect(total.recoveryPaise + total.outstandingPaise).toBe(total.capitalPaise);
  });
  it('keeps surplus within the same company and customer', () => {
    const surplus = target({ recoveryPaise: '300' });
    for (const otherLab of [{ customerId: 'customer-2' }, { companyId: 'company-2' }]) {
      const total = economicsTotals([surplus, target({ id: 'owing', recoveryPaise: '0', ...otherLab })]);
      expect(total).toMatchObject({ capitalPaise: BigInt(200), recoveryPaise: BigInt(100), outstandingPaise: BigInt(100), surplusPaise: BigInt(200) });
      expect(total.recoveryPaise + total.outstandingPaise).toBe(total.capitalPaise);
    }
  });
  it('covers an owing instrument within its own lab and keeps member recovery uncapped', () => {
    const rows = [target({ id: 'surplus', recoveryPaise: '300' }), target({ id: 'owing', recoveryPaise: '0' })];
    const lab = labTotals(rows, '2026-11-17')[0];
    for (const total of [economicsTotals(rows), lab]) {
      expect(total).toMatchObject({ capitalPaise: BigInt(200), recoveryPaise: BigInt(200), outstandingPaise: BigInt(0), surplusPaise: BigInt(100) });
      expect(total.recoveryPaise + total.outstandingPaise).toBe(total.capitalPaise);
    }
    expect(lab.members[0]).toMatchObject({ recoveryPaise: BigInt(300), sharePercent: 100 });
    expect(lab.members[1]).toMatchObject({ recoveryPaise: BigInt(0), sharePercent: 0 });
    expect(renderToStaticMarkup(<EconomicsLabTotal lab={lab} forecastWindowMonths={3} />)).toContain('Surplus \u20b91.00');
  });
  it('only flags surplus when the lab with surplus has an unconfirmed member', () => {
    const surplus = target({ recoveryPaise: '300' });
    const unconfirmed = target({ id: 'owing', recoveryPaise: '0', capitalEvidenceCurrent: false });
    expect(economicsTotals([surplus, unconfirmed]).unconfirmedSurplus).toBe(true);
    expect(economicsTotals([surplus, { ...unconfirmed, customerId: 'other' }]).unconfirmedSurplus).toBe(false);
    expect(economicsTotals([{ ...surplus, recoveryPaise: '150' }, unconfirmed]).unconfirmedSurplus).toBe(false);
  });
  it('only includes approved, unpooled surplus and carries the evidence confirmation rule', () => {
    const surplus = target({ capitalPaise: '100', recoveryPaise: '200', outstandingPaise: '0' });
    expect(economicsTotals([surplus])).toMatchObject({ surplusPaise: BigInt(100), unconfirmedSurplus: false });
    expect(economicsTotals([{ ...surplus, capitalEvidenceCurrent: false }])).toMatchObject({ surplusPaise: BigInt(100), unconfirmedSurplus: true });
    expect(economicsTotals([{ ...surplus, approval: 'rejected' }, { ...surplus, pooledIn: 'group' }]).surplusPaise).toBe(BigInt(0));
  });
});
