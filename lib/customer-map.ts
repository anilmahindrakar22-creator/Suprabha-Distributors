import { growthTierOrder, type GrowthTier } from '@/lib/growth-tier-types';
import type { ConstraintCategory } from '@/lib/wallet-diagnosis-types';
import { constraintIcons } from '@/lib/glance-icons';
import { parseLabMix, parseLabMixOptions, parseLabProfile, parseLabProfileOptions, parseLabSuggestions, type LabMix, type LabMixOptions, type LabProfile, type LabProfileOptions, type LabSuggestion } from '@/lib/lab-mix';

export const mapColours = { red: '#E24B4A', amber: '#EF9F27', green: '#1D9E75', grey: '#6b777b' } as const;
export type MapTone = keyof typeof mapColours;
export const toneMeanings: Record<MapTone, string> = { red: 'Overdue action or stuck order', amber: 'Needs a plan, diagnosis or decider', green: 'Share on target', grey: 'No data yet' };

const calendarDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const calendarYear = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' });
function customerDate(value: string): Date {
  const result = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${date(value)}T00:00:00+05:30` : value);
  if (!Number.isFinite(result.getTime())) throw new Error('Invalid customer date');
  return result;
}
export function formatCustomerDate(value: string, now = new Date()): string {
  const parsed = customerDate(value);
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(calendarYear.format(parsed) === calendarYear.format(now) ? {} : { year: 'numeric' }) }).format(parsed);
}
/** Compare calendar dates in India, including around midnight and year changes. */
export function customerMapDayDifference(value: string, now = new Date()): number {
  return (Date.parse(calendarDay.format(customerDate(value))) - Date.parse(calendarDay.format(now))) / 86_400_000;
}
export function formatLastVisit(value: string | null, now = new Date()): string {
  if (value === null) return 'Never';
  const days = customerMapDayDifference(value, now);
  return days === 0 ? 'today' : days < 0 ? `${-days} d ago` : formatCustomerDate(value, now);
}
export function formatActionDue(value: string, now = new Date()): string {
  const days = customerMapDayDifference(value, now);
  return days === 0 ? 'today' : days < 0 ? `${-days} d late` : `in ${days} d`;
}
export type MapPin = { tier?: GrowthTier | null; customerId: string; name: string; lat: number; lng: number; tone: MapTone; focus: boolean; openOrders: number };
export type ApproxGroup = { pinCode: string; lat: number; lng: number; count: number; tone: MapTone; openOrders: number };
export type MapPins = { tierMonth?: string | null; coverage: { placed: number; approx: number; total: number }; pins: MapPin[]; approxGroups: ApproxGroup[]; notOnMapCount: number; freshness: { calculatedAt: string; certified: boolean; walletAsOf?: string | null } };
export type UnplacedCustomers = { tierMonth?: string | null; page: number; pageSize: number; total: number; rows: { tier?: GrowthTier | null; customerId: string; name: string; city: string | null }[] };
export type PinLabs = Omit<UnplacedCustomers, 'rows'> & { rows: (UnplacedCustomers['rows'][number] & { tone: MapTone })[] };
export type SheetOrder = { orderId: string; orderNumber: string; stage: string; date: string; amountPaise?: number | null; priceApproval?: boolean };
export type SheetInstrument = { name: string; placedOn: string | null; serial: string | null; payback?: 'paying_back' | 'behind' | 'awaiting_data' | null; closedSystem?: boolean; lockInDays?: number | null };
export type LabSize = { testsPerDay: number; specialTestsPerMonth?: number; basis: 'lab_said' | 'observed'; reportedBy: string; reportedOn: string; statedMonthlySpendPaise?: number | null; spendReportedOn?: string };
export type CustomerSheetData = {
  customerId: string; name: string; city: string | null; owner: string | null; tier?: GrowthTier | null; phone: string | null;
  location: { lat?: number | null; lng?: number | null; version?: number; precision?: 'pin' | 'town'; approximate?: { pinCode: string } } | null;
  wallet?: { confidence: 'high' | 'medium' | 'low' | null; asOf: string | null };
  sharePermille?: number | null; walletPaise?: number | null; salesPaise?: number | null; gapPaise?: number | null;
  constraint: { category: ConstraintCategory; label: string; proven: boolean } | null;
  openOrders: number | null; lastVisit: string | null; nextActionDue: string | null; overdue: number | null;
  nextAction: { actionId: string; type: string; detail: string; dueOn: string; owned: boolean } | null;
  decider: { name: string; role: string | null; stance: 'supportive' | 'neutral' | 'unknown' | 'opposed' } | null;
  route: { name: string; champion: boolean; decider: boolean }[];
  instruments: { ours: SheetInstrument[]; theirs: SheetInstrument[]; moreCount: number };
  labSize?: LabSize | null;
  labMix?: LabMix | null;
  labMixOptions?: LabMixOptions;
  labProfile?: LabProfile | null;
  labProfileOptions?: LabProfileOptions;
  labSuggestions?: LabSuggestion[];
  labCanAddTest?: boolean;
  labProfileTotalOnly?: boolean;
  labAccess: boolean;
  openWork: SheetOrder[]; recentOrders: SheetOrder[]; contacts: { count: number; champions: number };
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid customer map response');
  return value as Record<string, unknown>;
}
function string(value: unknown): string { if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid customer map text'); return value; }
function number(value: unknown): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid customer map number'); return value; }
function count(value: unknown): number { const n = number(value); if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid customer map count'); return n; }
function boolean(value: unknown): boolean { if (typeof value !== 'boolean') throw new Error('Invalid customer map flag'); return value; }
function nullable<T>(value: unknown, parse: (v: unknown) => T): T | null { return value === null ? null : parse(value); }
function array<T>(value: unknown, parse: (v: unknown) => T): T[] { if (!Array.isArray(value)) throw new Error('Invalid customer map list'); return value.map(parse); }
function choice<T extends string>(value: unknown, choices: readonly T[]): T { if (!choices.includes(value as T)) throw new Error('Invalid customer map status'); return value as T; }
function coordinate(value: unknown, limit: number): number { const n = number(value); if (Math.abs(n) > limit) throw new Error('Invalid coordinate'); return n; }
function date(value: unknown): string { const s = string(value); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw new Error('Invalid date'); return s; }
function timestamp(value: unknown): string {
  const s = string(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s) || !Number.isFinite(Date.parse(s))) throw new Error('Invalid timestamp');
  date(s.slice(0, 10));
  return s;
}
function pinCode(value: unknown): string { const s = string(value); if (!/^[1-9][0-9]{5}$/.test(s)) throw new Error('Invalid PIN'); return s; }
function financial(row: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.filter(key => row[key] !== undefined).map(key => [key, nullable(row[key], count)]));
}
function tier(v: Record<string, unknown>): { tier?: GrowthTier | null } { return v.tier === undefined ? {} : { tier: nullable(v.tier, n => choice(n, growthTierOrder)) }; }
function tierMonth(v: Record<string, unknown>): { tierMonth?: string | null } { return v.tierMonth === undefined ? {} : { tierMonth: nullable(v.tierMonth, date) }; }
export function parseMapPins(value: unknown): MapPins {
  const v = object(value), c = object(v.coverage), f = object(v.freshness);
  const result = { ...tierMonth(v), coverage: { placed: count(c.placed), approx: count(c.approx), total: count(c.total) }, notOnMapCount: count(v.notOnMapCount),
    freshness: { calculatedAt: timestamp(f.calculatedAt), certified: boolean(f.certified), ...(f.walletAsOf === undefined ? {} : { walletAsOf: nullable(f.walletAsOf, date) }) },
    approxGroups: array(v.approxGroups, item => { const g = object(item); const members = count(g.count); if (!members) throw new Error('Invalid group count'); return { pinCode: pinCode(g.pinCode), lat: coordinate(g.lat, 90), lng: coordinate(g.lng, 180), count: members, tone: choice(g.tone, Object.keys(mapColours) as MapTone[]), openOrders: count(g.openOrders) }; }), pins: array(v.pins, item => {
    const p = object(item); return { ...tier(p), customerId: string(p.customerId), name: string(p.name), lat: coordinate(p.lat, 90), lng: coordinate(p.lng, 180), tone: choice(p.tone, Object.keys(mapColours) as MapTone[]), focus: boolean(p.focus), openOrders: count(p.openOrders) };
  }) };
  if (result.pins.length > 500 || result.approxGroups.length > 500 || result.coverage.placed + result.coverage.approx + result.notOnMapCount !== result.coverage.total) throw new Error('Invalid coverage');
  return result;
}
export function parseNotOnMap(value: unknown): UnplacedCustomers {
  const v = object(value); const result = { ...tierMonth(v), page: count(v.page), pageSize: count(v.pageSize), total: count(v.total), rows: array(v.rows, item => { const r = object(item); return { ...tier(r), customerId: string(r.customerId), name: string(r.name), city: nullable(r.city, string) }; }) };
  if (result.page < 1 || result.pageSize !== 20 || result.rows.length > 20) throw new Error('Invalid unplaced page');
  return result;
}
export function parsePinLabs(value: unknown): PinLabs {
  const page = parseNotOnMap(value);
  if (page.page > 4000 || page.rows.length > page.total) throw new Error('Invalid PIN page');
  return { ...page, rows: array(object(value).rows, item => { const r = object(item); return { ...tier(r), customerId: string(r.customerId), name: string(r.name), city: nullable(r.city, string), tone: choice(r.tone, Object.keys(mapColours) as MapTone[]) }; }) };
}
function optional<T>(value: unknown, parse: (v: unknown) => T): T | null { return value === undefined || value === null ? null : parse(value); }
function order(value: unknown): SheetOrder {
  const v = object(value), timestamp = string(v.date);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(timestamp) || !Number.isFinite(Date.parse(timestamp))) throw new Error('Invalid order date');
  date(timestamp.slice(0, 10));
  return { orderId: string(v.orderId), orderNumber: string(v.number), stage: string(v.stage), date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp)), ...(v.valuePaise === undefined ? {} : { amountPaise: nullable(v.valuePaise, count) }), ...(v.kind === undefined ? {} : { priceApproval: choice(v.kind, ['price', 'order']) === 'price' }) };
}
function instrument(value: unknown): { kind: 'ours' | 'theirs'; item: SheetInstrument } {
  const v = object(value), kind = choice(v.kind, ['ours', 'theirs'] as const);
  const payback = v.payback === undefined ? undefined : nullable(v.payback, n => choice(n, ['Paying back', 'Behind', 'Awaiting data'] as const));
  const days = optional(v.daysLeft, n => { const days = number(n); if (!Number.isSafeInteger(days)) throw new Error('Invalid countdown'); return days; });
  const closed = optional(v.closedSystem, n => choice(n, ['yes', 'no', 'unknown', 'true', 'false']));
  return { kind, item: { name: string(kind === 'ours' ? v.model : v.analyser ?? v.competitor), placedOn: optional(v.placedOn, date), serial: optional(v.serial, string), ...(payback === undefined ? {} : { payback: payback === 'Paying back' ? 'paying_back' : payback === 'Behind' ? 'behind' : 'awaiting_data' }), closedSystem: closed === 'yes' || closed === 'true', lockInDays: days } };
}
export function parseCustomerSheet(value: unknown): CustomerSheetData {
  const v = object(value), tiles = v.tiles === undefined ? {} : object(v.tiles);
  const instruments = v.instruments === undefined ? null : object(v.instruments);
  const rows = instruments ? array(instruments.rows, instrument) : [];
  const contacts = v.contacts === undefined ? null : object(v.contacts);
  const actions = object(v.actions);
  const call = optional(actions.call, string);
  if (call !== null && (!call.startsWith('tel:') || !/\d/.test(call.slice(4)))) throw new Error('Invalid phone');
  choice(actions.pin, ['place', 'move']);
  if (string(actions.orderCustomerId) !== v.customerId) throw new Error('Unexpected order customer');
  if (v.certified !== undefined) boolean(v.certified);
  const share = v.sharePermille === undefined ? undefined : nullable(v.sharePermille, count);
  const decider = object(v.decisionMaker);
  const hasDecider = decider.contactId !== undefined;
  if (hasDecider) string(decider.contactId);
  else { string(decider.label); boolean(decider.canAddContact); }
  const result: CustomerSheetData = {
    customerId: string(v.customerId), name: string(v.name), city: nullable(v.town, string), owner: optional(v.owner, n => string(object(n).email)), ...tier(v), phone: call?.slice(4) ?? null,
    location: optional(v.location, n => {
      const p = object(n);
      if (p.approximate !== undefined) return { approximate: { pinCode: pinCode(object(p.approximate).pinCode) } };
      return { lat: coordinate(p.lat, 90), lng: coordinate(p.lng, 180), version: count(p.version), precision: choice(p.precision, ['pin'] as const) };
    }),
    ...(v.wallet === undefined ? {} : { wallet: (() => { const w = object(v.wallet); return { confidence: nullable(w.confidence, n => choice(n, ['high', 'medium', 'low'] as const)), asOf: nullable(w.asOf, date) }; })() }),
    ...financial(tiles, ['walletPaise', 'salesPaise', 'gapPaise']),
    ...(share === undefined ? {} : { sharePermille: v.certified === false ? null : share }),
    constraint: optional(v.heldBackBy, n => { const r = object(n); return { category: choice(r.category, Object.keys(constraintIcons) as ConstraintCategory[]), label: string(r.label), proven: !boolean(r.priceUnproven) }; }),
    openOrders: optional(tiles.openOrders, count), lastVisit: optional(tiles.lastVisit, n => date(object(n).visitedOn)), nextActionDue: optional(tiles.nextActionDue, date), overdue: optional(tiles.overdue, count),
    nextAction: optional(v.nextAction, n => { const a = object(n); return { actionId: string(a.id), type: string(a.actionType), detail: string(a.detail), dueOn: date(a.dueOn), owned: boolean(a.canDone) }; }),
    decider: hasDecider ? { name: string(decider.name), role: optional(decider.businessRole, string), stance: choice(decider.stance, ['supporter', 'neutral', 'unknown', 'sceptical', 'blocker']) === 'supporter' ? 'supportive' : decider.stance === 'blocker' || decider.stance === 'sceptical' ? 'opposed' : decider.stance as 'neutral' | 'unknown' } : null,
    route: v.route === undefined || v.route === null ? [] : array(object(v.route).steps, n => { const r = object(n); const role = string(r.decisionRole); return { name: string(r.name), champion: string(r.stance) === 'champion', decider: role === 'final_approver' }; }),
    instruments: { ours: rows.filter(r => r.kind === 'ours').map(r => r.item), theirs: rows.filter(r => r.kind === 'theirs').map(r => r.item), moreCount: instruments ? count(instruments.moreCount) : 0 },
    ...(v.labMix === undefined ? {} : { labMix: nullable(v.labMix, parseLabMix) }),
    ...(v.labMixOptions === undefined ? {} : { labMixOptions: parseLabMixOptions(v.labMixOptions) }),
    ...(v.labProfile === undefined ? {} : { labProfile: nullable(v.labProfile, parseLabProfile) }),
    ...(v.labProfileOptions === undefined ? {} : { labProfileOptions: parseLabProfileOptions(v.labProfileOptions) }),
    ...(v.labSuggestions === undefined ? {} : { labSuggestions: parseLabSuggestions(v.labSuggestions) }),
    ...(v.labCanAddTest === undefined ? {} : { labCanAddTest: boolean(v.labCanAddTest) }),
    ...(v.labProfileTotalOnly === undefined ? {} : { labProfileTotalOnly: boolean(v.labProfileTotalOnly) }),
    labAccess: v.labAccess === undefined ? false : boolean(v.labAccess),
    ...(v.labSize === undefined ? {} : { labSize: nullable(v.labSize, n => {
      const report = object(n), testsPerDay = count(report.testsPerDay);
      if (testsPerDay < 1 || testsPerDay > 100000) throw new Error('Invalid lab size');
      const specialTestsPerMonth = report.specialTestsPerMonth === undefined ? undefined : count(report.specialTestsPerMonth);
      if (specialTestsPerMonth !== undefined && (specialTestsPerMonth < 1 || specialTestsPerMonth > 1000000)) throw new Error('Invalid lab size');
      if (report.statedMonthlySpendPaise !== undefined && report.statedMonthlySpendPaise !== null && report.spendReportedOn === undefined) throw new Error('Invalid lab size');
      return { testsPerDay, basis: choice(report.basis, ['lab_said', 'observed'] as const), reportedBy: string(report.reportedBy), reportedOn: date(report.reportedOn),
        ...(specialTestsPerMonth === undefined ? {} : { specialTestsPerMonth }),
        ...financial(report, ['statedMonthlySpendPaise']), ...(report.spendReportedOn === undefined ? {} : { spendReportedOn: date(report.spendReportedOn) }) } as LabSize;
    }) }),
    openWork: v.openWork === undefined ? [] : array(v.openWork, order), recentOrders: v.recentOrders === undefined ? [] : array(v.recentOrders, order), contacts: contacts ? { count: count(contacts.total), champions: count(contacts.champions) } : { count: 0, champions: 0 },
  };
  if (result.contacts.champions > result.contacts.count) throw new Error('Invalid contacts');
  if (rows.length > 3 || result.openWork.length > 3 || result.recentOrders.length > 3) throw new Error('Invalid sheet row limit');
  return result;
}
export type MapBounds = { south: number; west: number; north: number; east: number };
export function formatBoundingBox(bounds: MapBounds): string {
  const south = coordinate(bounds.south, 90), north = coordinate(bounds.north, 90), west = coordinate(bounds.west, 180), east = coordinate(bounds.east, 180);
  if (south >= north || west >= east || north - south > 4 || east - west > 4) throw new Error('Zoom in to load customers (at most 4° across).');
  return [south, west, north, east].map(n => n.toFixed(6)).join(',');
}
export async function readCustomerMap<T>(url: string, parse: (value: unknown) => T, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Customer map could not load. Try again.');
  return parse(await response.json());
}
