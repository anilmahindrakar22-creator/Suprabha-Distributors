import { describe, expect, it } from 'vitest';
import { buildWeek, parseWeek, parseWeekVisits, weekReasons, type WeekInput } from '@/lib/this-week';
import type { InstrumentSignalRow, InstrumentWindowRow } from '@/lib/instrument-watch';
import type { MyActionRow } from '@/lib/my-actions-types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const today = '2026-12-11';
const visit = (n: number, name: string, nextVisitOn: string) => ({ customerId: id(n), customerName: name, town: 'Pune', nextVisitOn, lastVisitOn: null, visitedBy: null });
const action = (n: number, name: string, dueOn: string, detail = 'send quote'): MyActionRow => ({ actionId: id(100 + n), customerId: id(n), customerName: name, city: 'Pune', actionType: 'visit', detail, dueOn, overdue: dueOn < today, constraintCategory: null, routeToDecider: null });
const windowRow = (n: number, name: string, over: Partial<InstrumentWindowRow> = {}): InstrumentWindowRow => ({ instrumentId: id(200 + n), customerId: id(n), customerName: name, town: 'Pune', area: 'microbiology', brand: 'VITEK', model: '2019', dueOn: '2027-01-20', daysLeft: 40, dueSource: 'age', step: 'met_decision_maker', expectedStep: 'demo_done', overdue: false, ...over });
const signal = (n: number, name: string, kind: InstrumentSignalRow['kind'], detail: Record<string, unknown> = {}): InstrumentSignalRow => ({ id: id(300 + n), customerId: id(n), customerName: name, town: 'Pune', kind, area: null, tallyItemKey: null, detail, detectedOn: '2026-12-10', version: 1 });
const week = (input: Partial<WeekInput>) => buildWeek({ today, ...input });

describe('This week ranking', () => {
  it('orders reasons overdue first, then signals, then due items', () => {
    const { rows } = week({
      visits: [visit(1, 'A visit due', '2026-12-14'), visit(2, 'B visit overdue', '2026-12-08')],
      actions: [action(3, 'C action due', '2026-12-12'), action(4, 'D action overdue', '2026-12-09')],
      windows: [windowRow(5, 'E upgrade due'), windowRow(6, 'F step overdue', { overdue: true })],
      signals: [signal(7, 'G new lab', 'new_lab'), signal(8, 'H jump', 'jump', { before: [12], after: [21], label: 'Dengue NS1 card' }), signal(9, 'I drop', 'drop', { before: [5], lastSaleOn: '2026-10-01', label: 'VITEK cards' }), signal(10, 'J new cat', 'new_category', { items: ['x'], labels: ['Dengue'] })],
    });
    expect(rows.map(row => row.reason)).toEqual(['visit_overdue', 'upgrade_step_overdue', 'action_overdue', 'signal_new_lab', 'signal_jump', 'signal_drop', 'signal_new_category', 'visit_due', 'action_due', 'upgrade_due']);
    expect(rows.map(row => row.reason)).toEqual([...weekReasons]);
    expect(rows[0]).toMatchObject({ reasonText: 'Visit overdue 3 days', button: 'log_visit', targetId: null });
    expect(rows[3]).toMatchObject({ button: 'record_instruments', reasonText: 'New lab: record instruments' });
    expect(rows[4]).toMatchObject({ button: 'open_signal', reasonText: 'Workload up: Dengue NS1 card 12 → 21 a month' });
    expect(rows[8]).toMatchObject({ button: 'open_action', targetId: id(103), reasonText: 'Action due Sat: send quote' });
    expect(rows[9]).toMatchObject({ button: 'open_upgrade', targetId: id(205), reasonText: 'Upgrade: demo due · VITEK 2019' });
  });
  it('breaks ties by earlier due date, then name', () => {
    const { rows } = week({ visits: [visit(1, 'Zed', '2026-12-09'), visit(2, 'Bee', '2026-12-10'), visit(3, 'Ann', '2026-12-10'), visit(4, 'Cat', '2026-12-08')] });
    expect(rows.map(row => row.customerName)).toEqual(['Cat', 'Zed', 'Ann', 'Bee']);
  });
  it('gives one row per lab with its most urgent reason and a count of the others', () => {
    const { rows, more } = week({
      visits: [visit(1, 'Care Lab', '2026-12-13')], actions: [action(1, 'Care Lab', '2026-12-09')], signals: [signal(1, 'Care Lab', 'new_lab')],
    });
    expect(more).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ customerId: id(1), reason: 'action_overdue', alsoCount: 2 });
  });
  it('uses the 7-day boundary for visits and actions', () => {
    const { rows } = week({ visits: [visit(1, 'Seven', '2026-12-18'), visit(2, 'Eight', '2026-12-19'), visit(3, 'Today', today)], actions: [action(4, 'Act seven', '2026-12-18'), action(5, 'Act eight', '2026-12-19')] });
    expect(rows.map(row => row.customerName).sort()).toEqual(['Act seven', 'Seven', 'Today']);
    expect(rows.find(row => row.customerName === 'Today')).toMatchObject({ reason: 'visit_due', reasonText: 'Visit due today' });
  });
  it('uses the 90-day boundary for upgrades, or no step recorded', () => {
    const { rows } = week({ windows: [windowRow(1, 'Ninety', { daysLeft: 90 }), windowRow(2, 'Ninety one', { daysLeft: 91 }), windowRow(3, 'No step', { daysLeft: 300, step: 'none' })] });
    expect(rows.map(row => row.customerName).sort()).toEqual(['Ninety', 'No step']);
  });
  it('caps at 20 rows and reports the rest', () => {
    const visits = Array.from({ length: 23 }, (_, index) => visit(index + 1, `Lab ${String(index + 1).padStart(2, '0')}`, '2026-12-10'));
    const result = week({ visits });
    expect(result.rows).toHaveLength(20);
    expect(result.more).toBe(3);
  });
  it('leaves out sources that are missing (partial) without failing', () => {
    expect(week({ visits: null, actions: null, windows: undefined, signals: [signal(1, 'Only', 'new_lab')] }).rows).toHaveLength(1);
    expect(week({})).toEqual({ rows: [], more: 0 });
  });
});

describe('This week parsers', () => {
  const row = { customerId: id(1), customerName: 'Care Lab', town: null, reason: 'visit_due', reasonText: 'Visit due Fri', dueOn: today, button: 'log_visit', targetId: null, alsoCount: 0 };
  const response = { today, rows: [row], more: 0, partial: ['upgrades'], signalsTotal: 0 };
  it('accepts a valid response', () => expect(parseWeek(response).rows).toHaveLength(1));
  it('rejects money keys and other extra keys', () => {
    expect(() => parseWeek({ ...response, rows: [{ ...row, monthlyPaise: '100' }] })).toThrow();
    expect(() => parseWeek({ ...response, totalPaise: '100' })).toThrow();
    expect(() => parseWeek({ ...response, rows: [{ ...row, amount: 5 }] })).toThrow();
  });
  it('rejects unknown reasons, sources, buttons and more than 20 rows', () => {
    expect(() => parseWeek({ ...response, rows: [{ ...row, reason: 'other' }] })).toThrow();
    expect(() => parseWeek({ ...response, partial: ['money'] })).toThrow();
    expect(() => parseWeek({ ...response, rows: [{ ...row, button: 'pay' }] })).toThrow();
    expect(() => parseWeek({ ...response, rows: Array.from({ length: 21 }, () => row) })).toThrow();
  });
  it('rejects extra keys on the visits source', () => {
    const visits = { today, rows: [visit(1, 'Care Lab', today)], total: 1 };
    expect(parseWeekVisits(visits).total).toBe(1);
    expect(() => parseWeekVisits({ ...visits, rows: [{ ...visits.rows[0], lastOrderPaise: '5' }] })).toThrow();
  });
});

