// Accounts "This week": one ranked list of labs that need action now. No money appears in any of these shapes.
import { nextStepLabel, signalReason, type InstrumentSignalRow, type InstrumentWindowRow } from '@/lib/instrument-watch';
import type { MyActionRow } from '@/lib/my-actions-types';

export const weekReasons = ['visit_overdue', 'upgrade_step_overdue', 'action_overdue', 'signal_new_lab', 'signal_drop', 'signal_jump', 'signal_new_category', 'visit_due', 'action_due', 'upgrade_due'] as const;
export type WeekReason = typeof weekReasons[number];
export const weekButtons = ['log_visit', 'record_instruments', 'open_signal', 'open_action', 'open_upgrade'] as const;
export type WeekButton = typeof weekButtons[number];
export const weekSources = ['visits', 'actions', 'upgrades', 'signals'] as const;
export type WeekSource = typeof weekSources[number];
export const weekMaxRows = 20;
export const signalsBaselineOn = '2026-12-16';
export const weekMaxSignalRows = 5;

export type WeekRow = {
  customerId: string; customerName: string; town: string | null; reason: WeekReason; reasonText: string;
  dueOn: string | null; button: WeekButton; targetId: string | null; alsoCount: number;
};
export type WeekResponse = { today: string; rows: WeekRow[]; more: number; partial: WeekSource[]; signalsTotal: number };
export type WeekVisit = { customerId: string; customerName: string; town: string | null; nextVisitOn: string; lastVisitOn: string | null; visitedBy: string | null };
export type WeekVisits = { today: string; rows: WeekVisit[]; total: number };
export type WeekInput = {
  today: string; visits?: WeekVisit[] | null; actions?: MyActionRow[] | null;
  windows?: InstrumentWindowRow[] | null; signals?: InstrumentSignalRow[] | null;
};

const dayMs = 86_400_000;
const isoDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
export const dayGap = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs);
const weekday = (date: string) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${date}T00:00:00Z`).getUTCDay()];
const plural = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const dueWhen = (today: string, date: string) => dayGap(today, date) === 0 ? 'today' : weekday(date);

type Candidate = Omit<WeekRow, 'alsoCount'>;
const signalReasons = { new_lab: 'signal_new_lab', jump: 'signal_jump', drop: 'signal_drop', new_category: 'signal_new_category' } as const;

function candidates(input: WeekInput): Candidate[] {
  const { today } = input; const found: Candidate[] = [];
  for (const row of input.visits ?? []) {
    const gap = dayGap(today, row.nextVisitOn);
    if (gap > 7) continue;
    found.push({ customerId: row.customerId, customerName: row.customerName, town: row.town, dueOn: row.nextVisitOn, button: 'log_visit', targetId: null,
      ...(gap < 0 ? { reason: 'visit_overdue', reasonText: `Visit overdue ${plural(-gap)}` } : { reason: 'visit_due', reasonText: `Visit due ${dueWhen(today, row.nextVisitOn)}` }) });
  }
  for (const row of input.actions ?? []) {
    const gap = dayGap(today, row.dueOn);
    if (gap > 7) continue;
    found.push({ customerId: row.customerId, customerName: row.customerName, town: row.city, dueOn: row.dueOn, button: 'open_action', targetId: row.actionId,
      ...(gap < 0 ? { reason: 'action_overdue', reasonText: `Action overdue ${plural(-gap)}: ${row.detail}` } : { reason: 'action_due', reasonText: `Action due ${dueWhen(today, row.dueOn)}: ${row.detail}` }) });
  }
  for (const row of input.windows ?? []) {
    const overdue = row.overdue;
    if (!overdue && row.daysLeft > 90 && row.step !== 'none') continue;
    const next = row.expectedStep === null ? 'ask when it will be replaced' : `${nextStepLabel(row.expectedStep).toLowerCase()} due`;
    found.push({ customerId: row.customerId, customerName: row.customerName, town: row.town, dueOn: row.dueOn, button: 'open_upgrade', targetId: row.instrumentId,
      reason: overdue ? 'upgrade_step_overdue' : 'upgrade_due', reasonText: `Upgrade: ${next} · ${[row.brand, row.model].filter(Boolean).join(' ')}` });
  }
  for (const row of input.signals ?? []) {
    // First-run backlog stays in "All signals" and is not shown in the weekly panel.
    if (row.detectedOn < signalsBaselineOn) continue;
    found.push({ customerId: row.customerId, customerName: row.customerName, town: row.town, dueOn: null, reason: signalReasons[row.kind],
      reasonText: signalReason(row), button: row.kind === 'new_lab' ? 'record_instruments' : 'open_signal', targetId: row.id });
  }
  return found;
}
const byUrgency = (a: Candidate, b: Candidate) => weekReasons.indexOf(a.reason) - weekReasons.indexOf(b.reason)
  || (a.dueOn === b.dueOn ? 0 : a.dueOn === null ? 1 : b.dueOn === null ? -1 : a.dueOn < b.dueOn ? -1 : 1)
  || a.customerName.localeCompare(b.customerName);

/** Pure merge: one row per lab (its most urgent reason), ranked, at most 20, with the count of other reasons. */
export function buildWeek(input: WeekInput): { rows: WeekRow[]; more: number } {
  const perLab = new Map<string, Candidate[]>();
  for (const item of candidates(input)) perLab.set(item.customerId, [...perLab.get(item.customerId) ?? [], item]);
  const labs = [...perLab.values()].map(list => { const sorted = [...list].sort(byUrgency); return { ...sorted[0], alsoCount: sorted.length - 1 }; });
  labs.sort(byUrgency);
  let signalRows = 0;
  const capped = labs.filter(row => !row.reason.startsWith('signal_') || ++signalRows <= weekMaxSignalRows);
  return { rows: capped.slice(0, weekMaxRows), more: Math.max(0, capped.length - weekMaxRows) };
}

// Strict parsers: exact keys, so an unexpected key (for example a money field) is a contract breach.
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => key in value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const nullableText = (value: unknown) => value === null || text(value);
const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const rowKeys = ['customerId', 'customerName', 'town', 'reason', 'reasonText', 'dueOn', 'button', 'targetId', 'alsoCount'] as const;
const visitKeys = ['customerId', 'customerName', 'town', 'nextVisitOn', 'lastVisitOn', 'visitedBy'] as const;

export function parseWeek(value: unknown): WeekResponse {
  const fail = () => { throw new Error('This week response is not valid'); };
  if (!object(value) || !exact(value, ['today', 'rows', 'more', 'partial', 'signalsTotal']) || !Number.isSafeInteger(value.signalsTotal) || (value.signalsTotal as number) < 0 || !isoDate(value.today) || !Array.isArray(value.rows) || value.rows.length > weekMaxRows
    || !Number.isSafeInteger(value.more) || (value.more as number) < 0 || !Array.isArray(value.partial)
    || !value.partial.every(item => (weekSources as readonly unknown[]).includes(item))) return fail();
  for (const row of value.rows) {
    if (!object(row) || !exact(row, rowKeys) || !uuid(row.customerId) || !text(row.customerName) || !nullableText(row.town)
      || !(weekReasons as readonly unknown[]).includes(row.reason) || !text(row.reasonText) || !(row.dueOn === null || isoDate(row.dueOn))
      || !(weekButtons as readonly unknown[]).includes(row.button) || !(row.targetId === null || uuid(row.targetId))
      || !Number.isSafeInteger(row.alsoCount) || (row.alsoCount as number) < 0) return fail();
  }
  return value as WeekResponse;
}

/** The visits source from the week gateway. */
export function parseWeekVisits(value: unknown): WeekVisits {
  const fail = () => { throw new Error('Week visits response is not valid'); };
  if (!object(value) || !exact(value, ['today', 'rows', 'total']) || !isoDate(value.today) || !Array.isArray(value.rows) || !Number.isSafeInteger(value.total)) return fail();
  for (const row of value.rows) {
    if (!object(row) || !exact(row, visitKeys) || !uuid(row.customerId) || !text(row.customerName) || !nullableText(row.town) || !isoDate(row.nextVisitOn)
      || !(row.lastVisitOn === null || isoDate(row.lastVisitOn)) || !nullableText(row.visitedBy)) return fail();
  }
  return value as WeekVisits;
}

/** Minimal check of the my-actions source; only the fields the week list uses are read. */
export function parseWeekActions(value: unknown): MyActionRow[] {
  if (!object(value) || !Array.isArray(value.rows)) throw new Error('My actions response is not valid');
  for (const row of value.rows) {
    if (!object(row) || !uuid(row.actionId) || !uuid(row.customerId) || !text(row.customerName) || !nullableText(row.city) || typeof row.detail !== 'string' || !isoDate(row.dueOn)) throw new Error('My actions response is not valid');
  }
  return value.rows as MyActionRow[];
}

export const weekChip = (reason: WeekReason) => reason.endsWith('overdue') ? 'Overdue' : reason.startsWith('signal') ? 'Signal' : reason.startsWith('visit') ? 'Visit' : reason.startsWith('action') ? 'Action' : 'Upgrade';
export const weekButtonLabel = (row: Pick<WeekRow, 'button' | 'customerName'>) => ({
  log_visit: `Log a visit for ${row.customerName}`, record_instruments: `Record instruments for ${row.customerName}`, open_signal: `Open signal for ${row.customerName}`,
  open_action: `Open action for ${row.customerName}`, open_upgrade: `Open upgrade for ${row.customerName}`,
})[row.button];
export const weekButtonText = (button: WeekButton) => ({ log_visit: 'Log visit', record_instruments: 'Record instruments', open_signal: 'Open signal', open_action: 'Open action', open_upgrade: 'Open upgrade' })[button];
