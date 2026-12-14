import { describe, expect, it } from 'vitest';
import { instrumentPayback, monthlyGpBars } from '@/lib/instrument-economics-payback';
import type { EconomicTarget } from '@/lib/instrument-economics-types';

const policy = { attractiveMonths: 24, reviewMonths: 36, exceptionMonths: 48 };
const target = { approval: 'approved', health: 'healthy', capitalPaise: '100', recoveryPaise: '50', outstandingPaise: '50', missingCostLines: 0, forecastMonths: null } as EconomicTarget;
const cell = (changes: Partial<EconomicTarget> = {}, date = '2026-12-14') => instrumentPayback({ ...target, ...changes }, date, policy);
const history = (values: string[]) => values.map((gpPaise, index) => ({ month: `2026-${String(index + 1).padStart(2, '0')}`, gpPaise, complete: true }));

describe('instrument payback cell', () => {
  it('applies approval, ended, pooled and paid back in that order', () => {
    expect(cell({ approval: 'proposed', health: 'inactive', pooledIn: 'g', outstandingPaise: '0' }).label).toBe('Awaiting approval');
    expect(cell({ health: 'inactive', pooledIn: 'g', outstandingPaise: '0' }).label).toBe('Ended');
    expect(cell({ effectiveTo: '2026-12-14', pooledIn: 'g' }).label).toBe('Ended');
    expect(cell({ pooledIn: 'g', outstandingPaise: '0' }).label).toBe('Pooled');
    expect(cell({ outstandingPaise: '0', forecastMonths: 12 })).toEqual({ label: 'Paid back', tone: 'success', starred: false });
  });
  it('marks incomplete data and unconfirmed surplus', () => {
    expect(cell({ outstandingPaise: '0', recoveryPaise: '200', capitalEvidenceCurrent: false }).starred).toBe(true);
    expect(cell({ outstandingPaise: '0', health: 'data_incomplete' }).starred).toBe(true);
    expect(cell({ outstandingPaise: '0', recoveryPaise: '200' }).starred).toBe(false);
  });
  it('uses ceil months from the business month, including year rollover', () => {
    expect(cell({ forecastMonths: 1.1 })).toMatchObject({ label: 'Feb 2027', detail: '2 months', starred: false });
    expect(cell({ forecastMonths: 0 })).toMatchObject({ label: 'Dec 2026', detail: '0 months' });
    expect(cell({ forecastMonths: 120 })).toMatchObject({ label: 'Dec 2036' });
    expect(cell({ forecastMonths: 120.01 }).label).toBe('Over 10 years');
  });
  it('uses the provisional estimate only without a forecast and marks it', () => {
    expect(cell({ provisionalPaybackMonths: 2.2 })).toMatchObject({ label: 'Mar 2027', detail: '3 months', starred: true });
    expect(cell({ forecastMonths: 1, provisionalPaybackMonths: 24 })).toMatchObject({ label: 'Jan 2027', starred: false });
  });
  it.each([[24, 'success'], [24.1, 'ink'], [36, 'ink'], [36.1, 'warning'], [48, 'warning'], [48.1, 'danger']] as const)('colours %s months using policy', (forecastMonths, tone) => {
    expect(cell({ forecastMonths }).tone).toBe(tone);
  });
  it('uses only the latest three GP entries for the nonpositive signal and never forecasts from one month', () => {
    expect(cell({ monthlyGp: history(['100000']) }).label).toBe('Too early');
    expect(cell({ monthlyGp: history(['-100', '-100']) }).label).toBe('Too early');
    expect(cell({ monthlyGp: history(['1000', '-20', '10', '10']) }).label).toBe('Not paying back');
    expect(cell({ monthlyGp: history(['-1000', '20', '10', '10']) }).label).toBe('Waiting for data');
    expect(cell().label).toBe('Too early');
  });
  it('does not substitute the client clock when the business date is absent', () => {
    expect(instrumentPayback({ ...target, forecastMonths: 2 }, undefined, policy).label).toBe('Waiting for data');
  });
});

describe('monthly GP bar tones', () => {
  it.each([
    [['100', '-50', '80', '40'], ['profit', 'loss', 'profit', 'fell']],
    [['100', '-50', '-20'], ['profit', 'loss', 'loss']],
    [['100', '100'], ['profit', 'profit']],
    [['0'], ['profit']],
    [['100', '0'], ['profit', 'fell']],
    [['-1'], ['loss']],
  ])('colours %j by sign and only the latest decline', (values, tones) => {
    expect(monthlyGpBars(history(values)).map(bar => bar.tone)).toEqual(tones);
  });
  it('preserves exact integer scaling and minimum bar heights', () => {
    expect(monthlyGpBars(history(['9007199254740993', '-100', '0']))).toEqual([
      { height: 100, tone: 'profit' },
      { height: 8, tone: 'loss' },
      { height: 8, tone: 'profit' },
    ]);
    expect(monthlyGpBars([])).toEqual([]);
  });
});
