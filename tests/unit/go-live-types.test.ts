import { describe, expect, it } from 'vitest';
import { goLiveRoles, normalizeGoLiveDaily, normalizeGoLiveView } from '../../lib/go-live-types';

const daily = () => ({
  days: Array.from({ length: 14 }, (_, n) => ({ day: `2026-12-${String(16-n).padStart(2, '0')}`, activePeople: 2, ordersEntered: 3, ordersLinkedToTally: 1, visitsLogged: 6 })),
  people: [{ email: 'staff@example.test', actionsToday: 3, visitsToday: 3 }],
  labsSized: { total: 12, thisWeek: 3 }, generatedAt: '2026-12-16T06:30:00Z',
});
const weekly = () => ({
  weeks: ['2026-12-14','2026-12-07','2026-11-30','2026-11-23','2026-11-16'].map(weekStart => ({ weekStart, ordersEntered: 3, ordersLinkedToTally: 1, tallySaleInvoices: 2, visitsLogged: 6, activePeople: 2 })),
  people: [], membersByRole: Object.fromEntries(goLiveRoles.map(role => [role, 0])), generatedAt: '2026-12-16T06:30:00Z',
});
describe('normalizeGoLiveDaily', () => {
  it('accepts a valid report', () => { const report = daily(); expect(normalizeGoLiveDaily(report)).toEqual(report); });
  it.each([
    ['13 days', (r: ReturnType<typeof daily>) => r.days.pop()],
    ['negative count', (r: ReturnType<typeof daily>) => { r.days[0].activePeople = -1; }],
    ['linked greater than entered', (r: ReturnType<typeof daily>) => { r.days[0].ordersLinkedToTally = 4; }],
    ['thisWeek greater than total', (r: ReturnType<typeof daily>) => { r.labsSized.thisWeek = 13; }],
    ['extra key', (r: ReturnType<typeof daily>) => Object.assign(r, { extra: true })],
    ['invalid date', (r: ReturnType<typeof daily>) => { r.days[0].day = '2026-02-30'; }],
    ['unsafe integer', (r: ReturnType<typeof daily>) => { r.days[0].visitsLogged = Number.MAX_SAFE_INTEGER + 1; }],
    ['too many people', (r: ReturnType<typeof daily>) => { r.people = Array.from({ length: 51 }, () => r.people[0]); }],
    ['extra nested key', (r: ReturnType<typeof daily>) => Object.assign(r.people[0], { extra: true })],
  ])('rejects %s', (_, change) => {
    const report = daily(); change(report);
    expect(() => normalizeGoLiveDaily(report)).toThrow('Invalid go-live daily report');
  });
});
describe('normalizeGoLiveView', () => {
  it('accepts weekly-only with daily null', () => expect(normalizeGoLiveView(weekly())).toEqual({ ...weekly(), daily: null }));
  it('accepts weekly with daily', () => expect(normalizeGoLiveView({ ...weekly(), daily: daily() }).daily).toEqual(daily()));
  it('accepts explicit daily null', () => expect(normalizeGoLiveView({ ...weekly(), daily: null }).daily).toBeNull());
  it('rejects invalid daily', () => expect(() => normalizeGoLiveView({ ...weekly(), daily: {} })).toThrow('Invalid go-live daily report'));
  it('rejects extra view keys', () => expect(() => normalizeGoLiveView({ ...weekly(), daily: null, extra: 1 })).toThrow());
});
