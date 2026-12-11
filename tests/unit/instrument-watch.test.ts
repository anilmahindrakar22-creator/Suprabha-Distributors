import { describe, expect, it } from 'vitest';
import {
  areaLabel, canUseInstrumentWatch, dueLabel, nextStepLabel, parseInstrumentLab, parseInstrumentSignals, parseInstrumentWindows, parseItemAreas,
  parseResolvedSignal, parseSavedInstrument, parseSetItemArea, signalReason, stepLabel,
} from '@/lib/instrument-watch';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const windowRow = { instrumentId: id, customerId: other, customerName: 'Care Laboratory', town: 'Kalaburagi', area: 'immunoassay', brand: 'Mindray', model: null, dueOn: '2027-03-15', daysLeft: 94, dueSource: 'age', step: 'none', expectedStep: 'met_decision_maker', overdue: false };
const windows = { rows: [windowRow], total: 1, openSignals: 2, page: 1, pageSize: 20 };
const instrument = { id, customerId: other, area: 'microbiology', brand: 'Vitek', model: 'Compact', ownership: 'rented', installedYear: 2019, installedApprox: true, contractEndsOn: null, supplier: 'Hubli Dealer', source: 'seen', plannedOn: null, plannedNote: null, step: 'demo_done', stepOn: '2026-12-01', status: 'active', version: 2, dueOn: '2025-07-01', dueSource: 'age', daysLeft: -528, windowOpen: true, expectedStep: 'registered', overdue: true };
const jump = { id, kind: 'jump', area: 'immunoassay', tallyItemKey: 'Dengue NS1 card', detail: { before: [12, 12, 12, 12, 12, 12], after: [21, 21], label: 'Dengue NS1 card' }, detectedOn: '2026-12-10', version: 1 };
const lab = { customer: { id: other, name: 'Care Laboratory', town: null }, instruments: [instrument], signals: [jump] };
const clone = <T,>(value: T): T => structuredClone(value);

describe('instrument watch parsers', () => {
  it('accepts valid responses', () => {
    expect(parseInstrumentWindows(windows).rows).toHaveLength(1);
    expect(parseInstrumentLab(lab).instruments[0].brand).toBe('Vitek');
    expect(parseInstrumentSignals({ rows: [{ ...jump, customerId: other, customerName: 'Care Laboratory', town: null }], total: 1, page: 1, pageSize: 20 }).total).toBe(1);
    expect(parseItemAreas({ rows: [{ tallyItemKey: 'k', name: 'Item', itemGroup: null, area: null, source: null }], total: 1, page: 1, pageSize: 50 }).rows).toHaveLength(1);
    expect(parseSavedInstrument({ instrument }).id).toBe(id);
    expect(parseResolvedSignal({ signal: { id, customerId: other, kind: 'new_lab', area: null, tallyItemKey: null, status: 'dismissed', note: 'Checked', instrumentId: null, version: 2 } }).status).toBe('dismissed');
    expect(parseSetItemArea({ tallyItemKey: 'k', area: null, source: 'manual' }).area).toBeNull();
  });
  it.each([
    ['bad area', (v: typeof windows) => { v.rows[0].area = 'radiology'; }],
    ['bad step', (v: typeof windows) => { v.rows[0].step = 'closed'; }],
    ['bad due source', (v: typeof windows) => { v.rows[0].dueSource = 'guess'; }],
    ['impossible date', (v: typeof windows) => { v.rows[0].dueOn = '2027-02-30'; }],
    ['text date', (v: typeof windows) => { v.rows[0].dueOn = 'March 2027'; }],
    ['money key', (v: typeof windows) => { Object.assign(v.rows[0], { amountPaise: 100 }); }],
    ['total below rows', (v: typeof windows) => { v.total = 0; }],
    ['bad page size', (v: typeof windows) => { v.pageSize = 50; }],
    ['top-level money key', (v: typeof windows) => { Object.assign(v, { totalPaise: 1 }); }],
  ])('rejects windows with %s', (_name, change) => {
    const value = clone(windows); change(value);
    expect(() => parseInstrumentWindows(value)).toThrow('Invalid instrument windows response');
  });
  it('rejects bad lab payloads', () => {
    const badOwnership = clone(lab); (badOwnership.instruments[0] as { ownership: string }).ownership = 'leased';
    const badYear = clone(lab); badYear.instruments[0].installedYear = 1899;
    const badDate = clone(lab); badDate.instruments[0].contractEndsOn = '2027-13-01' as never;
    const money = clone(lab); Object.assign(money.instruments[0], { rate: 5 });
    const signalMoney = clone(lab); Object.assign(signalMoney.signals[0].detail, { valuePaise: 5 });
    const jumpShape = clone(lab); jumpShape.signals[0].detail.after = [21];
    const kindArea = clone(lab); (kindArea.signals[0] as { kind: string }).kind = 'new_lab';
    for (const value of [badOwnership, badYear, badDate, money, signalMoney, jumpShape, kindArea]) expect(() => parseInstrumentLab(value)).toThrow('Invalid instrument lab response');
    expect(() => parseInstrumentLab({ ...lab, extra: 1 })).toThrow();
  });
  it('rejects bad saved, resolved and item area payloads', () => {
    expect(() => parseSavedInstrument({ instrument: { ...instrument, step: 'x' } })).toThrow();
    expect(() => parseResolvedSignal({ signal: { id, customerId: other, kind: 'new_lab', area: null, tallyItemKey: null, status: 'open', note: null, instrumentId: null, version: 1 } })).toThrow();
    expect(() => parseSetItemArea({ tallyItemKey: 'k', area: 'radiology', source: 'manual' })).toThrow();
    expect(() => parseItemAreas({ rows: [{ tallyItemKey: 'k', name: 'Item', itemGroup: null, area: null, source: null, gpPaise: 1 }], total: 1, page: 1, pageSize: 50 })).toThrow();
  });
});

describe('instrument watch labels', () => {
  it('words the due date for each source', () => {
    expect(dueLabel({ dueOn: '2027-03-15', daysLeft: 94, dueSource: 'planned' })).toBe('Upgrade due Mar 2027 · 94 days');
    expect(dueLabel({ dueOn: '2027-03-15', daysLeft: 94, dueSource: 'contract' })).toBe('Upgrade due Mar 2027 · 94 days');
    expect(dueLabel({ dueOn: '2027-07-01', daysLeft: 1, dueSource: 'age' })).toBe('Upgrade due Jul 2027 · 1 day');
    expect(dueLabel({ dueOn: '2027-07-01', daysLeft: 0, dueSource: 'age' })).toBe('Upgrade due Jul 2027 · today');
    expect(dueLabel({ dueOn: '2027-01-10', daysLeft: 30, dueSource: 'ask' })).toBe('Ask by 10 Jan 2027');
  });
  it('words overdue dates', () => {
    expect(dueLabel({ dueOn: '2026-12-01', daysLeft: -10, dueSource: 'contract' })).toBe('Upgrade due Dec 2026 · 10 days late');
    expect(dueLabel({ dueOn: '2026-12-09', daysLeft: -1, dueSource: 'ask' })).toBe('Ask by 9 Dec 2026 · 1 day late');
  });
  it('words steps, areas and signals', () => {
    expect(stepLabel('registered')).toBe('Registered with bioMérieux');
    expect(nextStepLabel('met_decision_maker')).toBe('Meet decision maker');
    expect(nextStepLabel('registered')).toBe('Register with bioMérieux');
    expect(areaLabel('haematology')).toBe('Haematology');
    expect(signalReason(jump as never)).toBe('Workload up: Dengue NS1 card 12 → 21 a month');
    expect(signalReason({ kind: 'new_lab', area: null, detail: { firstSaleOn: '2026-12-01' } })).toBe('New lab: record instruments');
    expect(signalReason({ kind: 'drop', area: 'microbiology', detail: { before: [1, 1, 1, 1, 1, 1], lastSaleOn: '2026-09-01', label: 'VITEK cards' } })).toBe('Stopped buying VITEK cards: did they change instrument?');
    expect(signalReason({ kind: 'new_category', area: 'molecular', detail: { items: ['a', 'b', 'c'], labels: ['A', 'B', 'C'] } })).toBe('New Molecular tests: A, B');
  });
  it('allows only sales, management and administrator', () => {
    expect(canUseInstrumentWatch(['sales'])).toBe(true);
    expect(canUseInstrumentWatch(['operations', 'billing'])).toBe(false);
    expect(canUseInstrumentWatch(undefined)).toBe(false);
  });
});
