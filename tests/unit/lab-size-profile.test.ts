import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildLabProfilePayload, LabSizeCard } from '@/components/lab-size-card';
import { parseAccountCommand } from '@/lib/account-types';
import { parseAddLabTestInput, parseLabMix, parseLabProfile, parseLabProfileInput, parseLabProfileOptions, parseLabSuggestions } from '@/lib/lab-mix';

const customerId = '19300000-0000-4000-8000-0000000000aa';
const key = 'idem-key-0123456789abcdef';
const generic = [{ min: 1, max: 20 }, { min: 21, max: 50 }, { min: 51, max: 100 }, { min: 101, max: null }];
const immuno = [{ min: 1, max: 14 }, { min: 15, max: 30 }, { min: 31, max: 60 }, { min: 61, max: null }];
const options = { areas: [
  { code: 'HAEM', name: 'Haematology', bands: generic, tests: [{ code: 'ESR', name: 'ESR' }] },
  { code: 'IMMUNO', name: 'Hormones', bands: immuno, tests: [{ code: 'TSH', name: 'TSH' }, { code: 'X_AB12CD34', name: 'Company test' }] },
] };
const profile = { reportedOn: '2026-12-03', reportedBy: 'sales@test.local', stale: false, basis: 'lab_said', panels: [{ panel: 'FERTILITY', name: 'Fertility', status: 'sent_out' }],
  areas: [
    { area: 'HAEM', name: 'Haematology', status: 'in_house', min: 21, max: 50, exact: false, specials: [{ test: 'ESR', name: 'ESR', perMonth: 40 }] },
    { area: 'IMMUNO', name: 'Hormones', status: 'sends_out', min: null, max: null, exact: false, specials: [] },
  ], totalMin: 21, totalMax: 50, specialsPerMonth: 40 };

describe('LabSizeCard total-only state', () => {
  it.each([
    { totalOnly: true, reportedOn: '2026-12-02', expected: true },
    { totalOnly: false, reportedOn: '2026-12-04', expected: false },
    { totalOnly: undefined, reportedOn: '2026-12-02', expected: false },
    { totalOnly: undefined, reportedOn: '2026-12-03', expected: false },
    { totalOnly: undefined, reportedOn: '2026-12-04', expected: true },
  ])('uses totalOnly=$totalOnly with total reported on $reportedOn', ({ totalOnly, reportedOn, expected }) => {
    const html = renderToStaticMarkup(createElement(LabSizeCard, {
      customerId, labProfile: parseLabProfile(profile),
      labSize: { testsPerDay: 80, basis: 'lab_said', reportedBy: 'Sales', reportedOn },
      totalOnly, options: parseLabProfileOptions(options), canAddTest: false, financial: false, onSaved: () => {},
    }));
    expect(html.includes('Total only · add segments')).toBe(expected);
  });
});

describe('lab profile read parsers', () => {
  it('parses profile, options and suggestions', () => {
    expect(parseLabProfile(profile).areas[0].specials[0]).toEqual({ test: 'ESR', name: 'ESR', perMonth: 40 });
    expect(parseLabProfileOptions(options).areas[1].tests[1].code).toBe('X_AB12CD34');
    expect(parseLabSuggestions([{ area: 'HAEM', buys: true, lastBoughtOn: '2026-12-03', units: 12 }, { area: 'COAG', buys: false, lastBoughtOn: null, units: 0 }])).toHaveLength(2);
  });
  it('accepts a company-added test as the busiest test', () => {
    const report = { reportId: customerId, reportedBy: 'a@b.c', reportedOn: '2026-12-01', stale: false,
      areas: [{ area: 'IMMUNO', name: 'Hormones', status: 'in_house', min: 20, max: 20, exact: true }],
      busiest: { test: 'AMH', name: 'AMH', min: 20, max: 20, exact: true }, panels: [], fit: 'clia', packWasteRisk: null, policyVersion: 1 };
    expect(parseLabMix(report).busiest?.test).toBe('AMH');
    expect(() => parseLabMix({ ...report, busiest: { ...report.busiest, test: 'amh!' } })).toThrow();
  });
  it.each([
    { ...profile, extra: 1 }, { ...profile, basis: 'guess' }, { ...profile, totalMax: 5 },
    { ...profile, areas: [{ ...profile.areas[1], specials: [{ test: 'TSH', name: 'TSH', perMonth: 5 }] }] },
    { ...profile, areas: [{ ...profile.areas[0], specials: [{ test: 'esr', name: 'ESR', perMonth: 40 }] }] },
    { ...profile, areas: [profile.areas[0], profile.areas[0]] },
  ])('rejects malformed profile %#', value => expect(() => parseLabProfile(value)).toThrow());
});

describe('record_lab_profile / add_lab_special_test commands', () => {
  const body = { action: 'record_lab_profile', customerId, idempotencyKey: key, basis: 'observed',
    areas: [{ area: 'HAEM', status: 'in_house', min: 21, max: 50 }, { area: 'IMMUNO', status: 'sends_out' }], specials: [{ test: 'ESR', perMonth: 40 }], note: ' hello ' };
  it('parses a valid profile and trims the note', () => {
    expect(parseAccountCommand(body)).toEqual({ action: 'record_lab_profile', payload: { customerId, idempotencyKey: key, basis: 'observed',
      areas: [{ area: 'HAEM', status: 'in_house', min: 21, max: 50 }, { area: 'IMMUNO', status: 'sends_out' }], specials: [{ test: 'ESR', perMonth: 40 }], note: 'hello' } });
  });
  it.each([
    { areas: [{ area: 'HAEM', status: 'sends_out' }] }, { specials: [{ test: 'ESR', perMonth: 0 }] }, { specials: [{ test: 'ESR', perMonth: 1 }, { test: 'ESR', perMonth: 2 }] },
    { specials: [{ test: 'bad', perMonth: 1 }] }, { basis: 'guess' }, { statedMonthlySpendPaise: -1 }, { extra: true }, { areas: [{ area: 'HAEM', status: 'in_house', min: 2, max: 3 }] },
  ])('rejects malformed profile %#', patch => expect(parseAccountCommand({ ...body, ...patch })).toBeNull());
  it('parses add_lab_special_test with a trimmed 2-60 character name', () => {
    expect(parseAccountCommand({ action: 'add_lab_special_test', area: 'HAEM', name: ' D-dimer ', idempotencyKey: key }))
      .toEqual({ action: 'add_lab_special_test', payload: { area: 'HAEM', name: 'D-dimer', idempotencyKey: key } });
    for (const name of ['a', 'x'.repeat(61)]) expect(() => parseAddLabTestInput({ area: 'HAEM', name })).toThrow();
    expect(() => parseAddLabTestInput({ area: 'NOPE', name: 'ok name' })).toThrow();
    expect(() => parseLabProfileInput((({ action: _a, idempotencyKey: _k, ...rest }) => rest)(body))).not.toThrow();
  });
});

describe('buildLabProfilePayload', () => {
  const extra = { basis: 'lab_said' as const, spendPaise: undefined, note: '', panels: undefined };
  const row = (status: 'in_house' | 'sends_out' | null, over = {}) => ({ status, suggested: false, count: null, specials: {}, ...over });
  it('never sends an unconfirmed suggestion', () => {
    const built = buildLabProfilePayload(customerId, { HAEM: row('in_house', { suggested: true, count: { min: 1, max: 20 } }), IMMUNO: row('sends_out') }, options.areas as never, extra);
    expect(built.payload.areas).toEqual([{ area: 'IMMUNO', status: 'sends_out' }]);
  });
  it('sends specials only for confirmed in-house segments and reports a missing size', () => {
    const built = buildLabProfilePayload(customerId, { HAEM: row('in_house', { count: { exact: 30 }, specials: { ESR: '40', X: '', Y: 'abc' } }), IMMUNO: row('in_house') }, options.areas as never, extra);
    expect(built.payload.areas).toEqual([{ area: 'HAEM', status: 'in_house', exact: 30 }]);
    expect(built.payload.specials).toEqual([{ test: 'ESR', perMonth: 40 }]);
    expect(built.missing).toEqual(['Hormones']);
  });
  it('omits spend unless provided and keeps earlier panels', () => {
    const built = buildLabProfilePayload(customerId, { HAEM: row('in_house', { count: { exact: 30 } }) }, options.areas as never, { ...extra, panels: profile.panels as never });
    expect(built.payload).not.toHaveProperty('statedMonthlySpendPaise');
    expect(built.payload.panels).toEqual([{ panel: 'FERTILITY', status: 'sent_out' }]);
  });
});
