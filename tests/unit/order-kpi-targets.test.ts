import { describe, expect, it } from 'vitest';
import { orderKpiTargets, targetStatus, targetText } from '../../lib/order-kpi-targets';

describe('owner KPI targets', () => {
  it.each([
    [95, 'orderFill', 'met'], [94.9, 'orderFill', 'missed'],
    [5, 'corrections', 'met'], [5.1, 'corrections', 'missed'],
  ] as const)('judges %s for %s as %s', (percent, key, status) => {
    expect(targetStatus({ numerator: percent, denominator: 100, percent }, orderKpiTargets[key])).toBe(status);
  });
  it('requires ten samples and a rate', () => {
    for (const denominator of [1, 9]) expect(targetStatus({ numerator: 1, denominator, percent: 100 }, orderKpiTargets.orderFill)).toBe('too_early');
    expect(targetStatus({ numerator: 0, denominator: 0, percent: 100 }, orderKpiTargets.orderFill)).toBe('no_data');
    expect(targetStatus({ numerator: 0, denominator: 10, percent: null }, orderKpiTargets.orderFill)).toBe('no_data');
    expect(targetStatus({ numerator: 10, denominator: 10, percent: 100 }, orderKpiTargets.orderFill)).toBe('met');
  });
  it('describes both directions', () => {
    expect(targetText(orderKpiTargets.orderFill)).toBe('Target 95% or more');
    expect(targetText(orderKpiTargets.corrections)).toBe('Target 5% or fewer');
  });
});
