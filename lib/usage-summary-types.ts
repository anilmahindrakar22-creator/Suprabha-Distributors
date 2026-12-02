export type UsageSummary = {
  days: 14;
  screens: { role: string; screen: string; opens: number; people: number }[];
  people: { email: string; sessions: number; screenOpens: number; topScreens: string[]; lastSeenAt: string }[];
  devices: { phone: number; desktop: number };
  failedSearches: { screen: string; text: string; count: number }[];
  errors: { path: string; status: number; count: number; lastAt: string }[];
  slow: { path: string; count: number; medianMs: number; maxMs: number }[];
  feedback: { email: string; screen: string; note: string; at: string }[];
  generatedAt: string;
};
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keys = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(k => Object.hasOwn(v, k));
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const iso = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v));
const strings = (v: Record<string, unknown>, names: string[]) => names.every(k => typeof v[k] === 'string');
const counts = (v: Record<string, unknown>, names: string[]) => names.every(k => integer(v[k]));
const rows = (v: unknown, names: string[], valid: (row: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every(row => object(row) && keys(row, names) && valid(row));
export function normalizeUsageSummary(input: unknown): UsageSummary {
  if (!object(input) || !keys(input, ['days', 'screens', 'people', 'devices', 'failedSearches', 'errors', 'slow', 'feedback', 'generatedAt'])
    || input.days !== 14 || !iso(input.generatedAt)
    || !rows(input.screens, ['role', 'screen', 'opens', 'people'], r => strings(r, ['role', 'screen']) && counts(r, ['opens', 'people']))
    || !rows(input.people, ['email', 'sessions', 'screenOpens', 'topScreens', 'lastSeenAt'], r => strings(r, ['email']) && counts(r, ['sessions', 'screenOpens']) && Array.isArray(r.topScreens) && r.topScreens.every(s => typeof s === 'string') && iso(r.lastSeenAt))
    || !object(input.devices) || !keys(input.devices, ['phone', 'desktop']) || !counts(input.devices, ['phone', 'desktop'])
    || !rows(input.failedSearches, ['screen', 'text', 'count'], r => strings(r, ['screen', 'text']) && integer(r.count))
    || !rows(input.errors, ['path', 'status', 'count', 'lastAt'], r => strings(r, ['path']) && counts(r, ['status', 'count']) && iso(r.lastAt))
    || !rows(input.slow, ['path', 'count', 'medianMs', 'maxMs'], r => strings(r, ['path']) && counts(r, ['count', 'medianMs', 'maxMs']))
    || !rows(input.feedback, ['email', 'screen', 'note', 'at'], r => strings(r, ['email', 'screen', 'note']) && iso(r.at))) throw new Error('Invalid usage summary');
  return input as unknown as UsageSummary;
}
