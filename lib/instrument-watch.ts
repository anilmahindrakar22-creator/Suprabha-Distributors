// Instrument upgrade watch: response types, strict parsers and plain-word labels.
// Gateway: public.stockflow_instrument_watch_gateway. No money appears in any of these shapes.

/** A lab area code from stockflow_lab_areas (for example HAEM, COAG); names come from the labAreas list the server returns. */
export type InstrumentArea = string;
export type LabArea = { code: string; name: string };
export const instrumentSteps = ['none', 'met_decision_maker', 'demo_done', 'quote_sent', 'registered', 'won', 'lost'] as const;
export type InstrumentStep = typeof instrumentSteps[number];
export const instrumentOwnerships = ['owned', 'rented', 'reagent_rental', 'unknown'] as const;
export type InstrumentOwnership = typeof instrumentOwnerships[number];
export const instrumentSources = ['seen', 'lab_said', 'our_view'] as const;
export type InstrumentSource = typeof instrumentSources[number];
export type InstrumentDueSource = 'planned' | 'contract' | 'age' | 'ask';
export type InstrumentExpectedStep = 'none' | 'met_decision_maker' | 'demo_done' | 'quote_sent' | 'registered';
export type SignalKind = 'new_lab' | 'jump' | 'drop' | 'new_category';

export type InstrumentWindowRow = {
  instrumentId: string; customerId: string; customerName: string; town: string | null; area: InstrumentArea;
  brand: string; model: string | null; dueOn: string; daysLeft: number; dueSource: InstrumentDueSource;
  step: InstrumentStep; expectedStep: InstrumentExpectedStep | null; overdue: boolean;
};
export type InstrumentWindows = { rows: InstrumentWindowRow[]; total: number; openSignals: number; page: number; pageSize: 20; labAreas: LabArea[] };

export type LabInstrument = {
  id: string; customerId: string; area: InstrumentArea; brand: string; model: string | null; ownership: InstrumentOwnership;
  installedYear: number | null; installedApprox: boolean; contractEndsOn: string | null; supplier: string | null;
  source: InstrumentSource; plannedOn: string | null; plannedNote: string | null; step: InstrumentStep; stepOn: string | null;
  status: 'active' | 'replaced' | 'removed'; version: number; dueOn: string; dueSource: InstrumentDueSource; daysLeft: number;
  windowOpen: boolean; expectedStep: InstrumentExpectedStep | null; overdue: boolean;
};

export type SignalDetail =
  | { kind: 'new_lab'; firstSaleOn: string }
  | { kind: 'jump'; before: number[]; after: number[]; label: string }
  | { kind: 'drop'; before: number[]; lastSaleOn: string; label: string }
  | { kind: 'new_category'; items: string[]; labels: string[] };
export type InstrumentSignal = {
  id: string; kind: SignalKind; area: InstrumentArea | null; tallyItemKey: string | null;
  detail: Record<string, unknown>; detectedOn: string; version: number;
};
export type InstrumentSignalRow = InstrumentSignal & { customerId: string; customerName: string; town: string | null };
export type InstrumentLabDetail = {
  customer: { id: string; name: string; town: string | null }; instruments: LabInstrument[]; signals: InstrumentSignal[]; labAreas: LabArea[];
};
export type InstrumentSignals = { rows: InstrumentSignalRow[]; total: number; page: number; pageSize: 20; labAreas?: LabArea[] };
/** One item and its test type. `source` says whether the area is confirmed by a person or only suggested; changedBy/changedOn describe the last confirmed change. */
export type ItemAreaRow = { tallyItemKey: string; name: string; itemGroup: string | null; area: InstrumentArea | null; source: 'confirmed' | 'suggested' | null; changedBy: string | null; changedOn: string | null };
export type ItemAreas = { rows: ItemAreaRow[]; total: number; page: number; pageSize: 50; labAreas: LabArea[] };
export type ResolvedSignal = {
  id: string; customerId: string; kind: SignalKind; area: InstrumentArea | null; tallyItemKey: string | null;
  status: 'converted' | 'dismissed'; note: string | null; instrumentId: string | null; version: number;
};
export type SetItemAreaResult = { tallyItemKey: string; area: InstrumentArea | null; source: 'confirmed'; changedBy: string | null; changedOn: string | null };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const nullableText = (value: unknown): value is string | null => value === null || text(value);
const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const nullableDate = (value: unknown) => value === null || date(value);
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const integer = (value: unknown) => Number.isSafeInteger(value);
const oneOf = (value: unknown, values: readonly string[]) => typeof value === 'string' && values.includes(value);
const nullableOneOf = (value: unknown, values: readonly string[]) => value === null || oneOf(value, values);
const quantities = (value: unknown, length: number) => Array.isArray(value) && value.length === length && value.every(item => typeof item === 'number' && Number.isFinite(item) && item >= 0);
// Exactly these keys: an unexpected key (for example a money field) is a contract breach.
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => key in value);
const areaCode = (value: unknown) => typeof value === 'string' && /^[A-Z0-9_]{1,20}$/.test(value);
const nullableAreaCode = (value: unknown) => value === null || areaCode(value);
const validLabAreas = (value: unknown) => Array.isArray(value) && value.length <= 40 && value.every(item => object(item) && exact(item, ['code', 'name']) && areaCode(item.code) && text(item.name));
const dueSources = ['planned', 'contract', 'age', 'ask'] as const;
const expectedSteps = ['none', 'met_decision_maker', 'demo_done', 'quote_sent', 'registered'] as const;
const signalKinds = ['new_lab', 'jump', 'drop', 'new_category'] as const;

const windowKeys = ['instrumentId', 'customerId', 'customerName', 'town', 'area', 'brand', 'model', 'dueOn', 'daysLeft', 'dueSource', 'step', 'expectedStep', 'overdue'] as const;
const instrumentKeys = ['id', 'customerId', 'area', 'brand', 'model', 'ownership', 'installedYear', 'installedApprox', 'contractEndsOn', 'supplier', 'source', 'plannedOn', 'plannedNote', 'step', 'stepOn', 'status', 'version', 'dueOn', 'dueSource', 'daysLeft', 'windowOpen', 'expectedStep', 'overdue'] as const;
const signalKeys = ['id', 'kind', 'area', 'tallyItemKey', 'detail', 'detectedOn', 'version'] as const;

function validWindowRow(row: unknown): boolean {
  return object(row) && exact(row, windowKeys) && uuid(row.instrumentId) && uuid(row.customerId) && text(row.customerName) && nullableText(row.town)
    && areaCode(row.area) && text(row.brand) && nullableText(row.model) && date(row.dueOn) && integer(row.daysLeft)
    && oneOf(row.dueSource, dueSources) && oneOf(row.step, instrumentSteps) && nullableOneOf(row.expectedStep, expectedSteps) && typeof row.overdue === 'boolean';
}
function validInstrument(row: unknown): boolean {
  return object(row) && exact(row, instrumentKeys) && uuid(row.id) && uuid(row.customerId) && areaCode(row.area) && text(row.brand)
    && nullableText(row.model) && oneOf(row.ownership, instrumentOwnerships)
    && (row.installedYear === null || (Number.isSafeInteger(row.installedYear) && Number(row.installedYear) >= 1990 && Number(row.installedYear) <= 2200))
    && typeof row.installedApprox === 'boolean' && nullableDate(row.contractEndsOn) && nullableText(row.supplier) && oneOf(row.source, instrumentSources)
    && nullableDate(row.plannedOn) && nullableText(row.plannedNote) && oneOf(row.step, instrumentSteps) && nullableDate(row.stepOn)
    && oneOf(row.status, ['active', 'replaced', 'removed']) && Number.isSafeInteger(row.version) && Number(row.version) >= 1
    && date(row.dueOn) && oneOf(row.dueSource, dueSources) && integer(row.daysLeft) && typeof row.windowOpen === 'boolean'
    && nullableOneOf(row.expectedStep, expectedSteps) && typeof row.overdue === 'boolean';
}
function validDetail(kind: unknown, detail: unknown): boolean {
  if (!object(detail)) return false;
  if (kind === 'new_lab') return exact(detail, ['firstSaleOn']) && date(detail.firstSaleOn);
  if (kind === 'jump') return (exact(detail, ['before', 'after', 'label']) || (exact(detail, ['before', 'after', 'label', 'reason']) && text(detail.reason) && detail.reason.length <= 120)) && quantities(detail.before, 6) && quantities(detail.after, 2) && text(detail.label);
  if (kind === 'drop') return exact(detail, ['before', 'lastSaleOn', 'label']) && quantities(detail.before, 6) && date(detail.lastSaleOn) && text(detail.label);
  if (kind === 'new_category') return exact(detail, ['items', 'labels']) && Array.isArray(detail.items) && detail.items.every(text) && Array.isArray(detail.labels) && detail.labels.every(text);
  return false;
}
function validSignalShape(row: Record<string, unknown>): boolean {
  const { kind } = row;
  const areaOk = kind === 'new_lab' ? row.area === null && row.tallyItemKey === null
    : kind === 'new_category' ? areaCode(row.area) && row.tallyItemKey === null
      : areaCode(row.area) && text(row.tallyItemKey);
  return oneOf(kind, signalKinds) && areaOk && validDetail(kind, row.detail) && date(row.detectedOn) && Number.isSafeInteger(row.version) && Number(row.version) >= 1 && uuid(row.id);
}
const validSignal = (row: unknown) => object(row) && exact(row, signalKeys) && validSignalShape(row);
const pageOk = (value: unknown) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 4000;

export function parseInstrumentWindows(value: unknown): InstrumentWindows {
  if (!object(value) || !exact(value, ['rows', 'total', 'openSignals', 'page', 'pageSize', 'labAreas']) || !validLabAreas(value.labAreas) || !Array.isArray(value.rows) || !count(value.total) || !count(value.openSignals)
    || !pageOk(value.page) || value.pageSize !== 20 || value.rows.length > 20 || value.rows.length > Number(value.total) || !value.rows.every(validWindowRow)) {
    throw new Error('Invalid instrument windows response');
  }
  return value as InstrumentWindows;
}

export function parseInstrumentLab(value: unknown): InstrumentLabDetail {
  if (!object(value) || !exact(value, ['customer', 'instruments', 'signals', 'labAreas']) || !validLabAreas(value.labAreas) || !object(value.customer) || !exact(value.customer, ['id', 'name', 'town'])
    || !uuid(value.customer.id) || !text(value.customer.name) || !nullableText(value.customer.town)
    || !Array.isArray(value.instruments) || !value.instruments.every(validInstrument) || !Array.isArray(value.signals) || !value.signals.every(validSignal)) {
    throw new Error('Invalid instrument lab response');
  }
  return value as InstrumentLabDetail;
}

export function parseInstrumentSignals(value: unknown): InstrumentSignals {
  if (!object(value) || !(exact(value, ['rows', 'total', 'page', 'pageSize']) || (exact(value, ['rows', 'total', 'page', 'pageSize', 'labAreas']) && validLabAreas(value.labAreas))) || !Array.isArray(value.rows) || !count(value.total) || !pageOk(value.page)
    || value.pageSize !== 20 || value.rows.length > 20 || value.rows.length > Number(value.total)
    || !value.rows.every(row => object(row) && exact(row, [...signalKeys, 'customerId', 'customerName', 'town']) && uuid(row.customerId) && text(row.customerName) && nullableText(row.town) && validSignalShape(row))) {
    throw new Error('Invalid instrument signals response');
  }
  return value as InstrumentSignals;
}

export function parseItemAreas(value: unknown): ItemAreas {
  if (!object(value) || !exact(value, ['rows', 'total', 'page', 'pageSize', 'labAreas']) || !validLabAreas(value.labAreas) || !Array.isArray(value.rows) || !count(value.total) || !pageOk(value.page)
    || value.pageSize !== 50 || value.rows.length > 50 || value.rows.length > Number(value.total)
    || !value.rows.every(row => object(row) && exact(row, ['tallyItemKey', 'name', 'itemGroup', 'area', 'source', 'changedBy', 'changedOn']) && text(row.tallyItemKey) && text(row.name) && nullableText(row.itemGroup)
      && nullableAreaCode(row.area) && nullableOneOf(row.source, ['confirmed', 'suggested']) && nullableText(row.changedBy) && nullableDate(row.changedOn))) {
    throw new Error('Invalid item areas response');
  }
  return value as ItemAreas;
}

export function parseSavedInstrument(value: unknown): LabInstrument {
  if (!object(value) || !exact(value, ['instrument']) || !validInstrument(value.instrument)) throw new Error('Invalid instrument response');
  return value.instrument as LabInstrument;
}

export function parseResolvedSignal(value: unknown): ResolvedSignal {
  if (!object(value) || !exact(value, ['signal']) || !object(value.signal)) throw new Error('Invalid signal response');
  const row = value.signal;
  if (!exact(row, ['id', 'customerId', 'kind', 'area', 'tallyItemKey', 'status', 'note', 'instrumentId', 'version']) || !uuid(row.id) || !uuid(row.customerId)
    || !oneOf(row.kind, signalKinds) || !nullableAreaCode(row.area) || !nullableText(row.tallyItemKey) || !oneOf(row.status, ['converted', 'dismissed'])
    || !nullableText(row.note) || !(row.instrumentId === null || uuid(row.instrumentId)) || !Number.isSafeInteger(row.version) || Number(row.version) < 1) {
    throw new Error('Invalid signal response');
  }
  return row as ResolvedSignal;
}

export function parseSetItemArea(value: unknown): SetItemAreaResult {
  if (!object(value) || !exact(value, ['tallyItemKey', 'area', 'source', 'changedBy', 'changedOn']) || !text(value.tallyItemKey) || !nullableAreaCode(value.area) || value.source !== 'confirmed' || !nullableText(value.changedBy) || !nullableDate(value.changedOn)) {
    throw new Error('Invalid item area response');
  }
  return value as SetItemAreaResult;
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const [monthNumber, dayNumber] = [(iso: string) => Number(iso.slice(5, 7)), (iso: string) => Number(iso.slice(8, 10))];
const monthYear = (iso: string) => `${months[monthNumber(iso) - 1]} ${iso.slice(0, 4)}`;
const dayMonthYear = (iso: string) => `${dayNumber(iso)} ${monthYear(iso)}`;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export function dueLabel(row: { dueOn: string; daysLeft: number; dueSource: InstrumentDueSource }): string {
  const late = row.daysLeft < 0;
  const gap = late ? `${days(-row.daysLeft)} late` : row.daysLeft === 0 ? 'today' : days(row.daysLeft);
  if (row.dueSource === 'ask') return `Ask by ${dayMonthYear(row.dueOn)}${late ? ` · ${gap}` : ''}`;
  return `Upgrade due ${monthYear(row.dueOn)} · ${gap}`;
}

export const stepLabels: Record<InstrumentStep, string> = {
  none: 'Not started', met_decision_maker: 'Met decision maker', demo_done: 'Demo done', quote_sent: 'Quote sent',
  registered: 'Registered with bioMérieux', won: 'Won', lost: 'Lost',
};
export const stepLabel = (step: InstrumentStep) => stepLabels[step];
const nextSteps: Record<InstrumentExpectedStep, string> = {
  none: 'Learn the plan', met_decision_maker: 'Meet decision maker', demo_done: 'Demo', quote_sent: 'Quote', registered: 'Register with bioMérieux',
};
/** The step to take next, in the words used on Today. */
export const nextStepLabel = (expected: InstrumentExpectedStep) => nextSteps[expected];

/** The name of an area code from the server's labAreas list; an unknown code is shown as itself. */
export const areaName = (area: InstrumentArea, labAreas: readonly LabArea[] = []) => labAreas.find(item => item.code === area)?.name ?? area;
export const ownershipLabels: Record<InstrumentOwnership, string> = { owned: 'Owned', rented: 'Rented', reagent_rental: 'Reagent rental', unknown: 'Not known' };
export const sourceLabels: Record<InstrumentSource, string> = { seen: 'Seen by us', lab_said: 'Lab said', our_view: 'Our view' };

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** One plain line saying why a signal exists. Quantities are kits, never money. */
export function signalReason(signal: Pick<InstrumentSignal, 'kind' | 'area' | 'detail'>, labAreas: readonly LabArea[] = []): string {
  const detail = signal.detail;
  if (signal.kind === 'new_lab') return 'New lab: record instruments';
  if (signal.kind === 'jump' && Array.isArray(detail.before) && Array.isArray(detail.after) && typeof detail.label === 'string') {
    const lead = typeof detail.reason === 'string' && detail.reason ? detail.reason : `Workload up: ${detail.label}`;
    return `${lead}${typeof detail.reason === 'string' && detail.reason ? ':' : ''} ${Math.round(average(detail.before as number[]))} → ${Math.round(average(detail.after as number[]))} a month`;
  }
  if (signal.kind === 'drop' && typeof detail.label === 'string') return `Stopped buying ${detail.label}: did they change instrument?`;
  if (signal.kind === 'new_category' && Array.isArray(detail.labels)) {
    const names = (detail.labels as string[]).slice(0, 2).join(', ');
    return `New ${signal.area ? areaName(signal.area, labAreas) : ''} tests: ${names}`.replace('  ', ' ');
  }
  return 'Check instrument plan';
}

/** Instruments Today and Accounts may call the API for; the server stays the authority. */
export const instrumentWatchRoles = ['administrator', 'management', 'sales'] as const;
export const canUseInstrumentWatch = (roles: readonly string[] | undefined) => !!roles && roles.some(role => (instrumentWatchRoles as readonly string[]).includes(role));
