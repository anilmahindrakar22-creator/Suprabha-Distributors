export type UsageKind = 'session' | 'screen' | 'search' | 'error' | 'slow' | 'feedback';
export type UsageDevice = 'phone' | 'desktop';
export type UsageEvent = { kind: UsageKind; screen: string; at: string; detail: Record<string, string | number> };
export type UsageBatch = { sessionId: string; device: UsageDevice; events: UsageEvent[] };
export const usageBatchMaxBytes = 16_384;
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(k => Object.hasOwn(v, k));
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const length = (v: string) => Array.from(v).length;
export function normalizeUsageBatch(input: unknown): UsageBatch | null {
  if (!object(input) || !keys(input, ['sessionId', 'device', 'events']) || typeof input.sessionId !== 'string'
    || !/^[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}$(?![\s\S])/i.test(input.sessionId.replace(/^\{(.*)\}$/, '$1'))
    || (input.device !== 'phone' && input.device !== 'desktop') || !Array.isArray(input.events) || input.events.length < 1 || input.events.length > 20) return null;
  const events: UsageEvent[] = [];
  for (const e of input.events) {
    if (!object(e) || !keys(e, ['kind', 'screen', 'at', 'detail']) || typeof e.screen !== 'string' || !/^[a-z0-9_-]{1,40}$(?![\s\S])/.test(e.screen)
      || typeof e.at !== 'string' || !Number.isFinite(Date.parse(e.at)) || !object(e.detail)) return null;
    const d = e.detail;
    let detail: UsageEvent['detail'];
    switch (e.kind) {
      case 'session': case 'screen':
        if (!keys(d, [])) return null;
        detail = {}; break;
      case 'search':
        if (!int(d.length, 1, 200) || !int(d.results, 0, 100000) || !keys(d, d.results === 0 ? ['length', 'results', 'text'] : ['length', 'results'])) return null;
        if (d.results === 0 && (typeof d.text !== 'string' || length(d.text) < 1 || length(d.text) > 80)) return null;
        detail = { length: d.length, results: d.results, ...(d.results === 0 ? { text: d.text as string } : {}) }; break;
      case 'error':
        if (!keys(d, ['status', 'path']) || !int(d.status, 0, 599) || typeof d.path !== 'string' || !/^(\/api\/[A-Za-z0-9/_-]{0,75}|client)$(?![\s\S])/.test(d.path)) return null;
        detail = { status: d.status, path: d.path }; break;
      case 'slow':
        if (!keys(d, ['ms', 'path']) || !int(d.ms, 3000, 600000) || typeof d.path !== 'string' || !/^\/api\/[A-Za-z0-9/_-]{0,75}$(?![\s\S])/.test(d.path)) return null;
        detail = { ms: d.ms, path: d.path }; break;
      case 'feedback':
        if (!keys(d, ['note']) || typeof d.note !== 'string' || length(d.note.replace(/^ +| +$/g, '')) < 1 || length(d.note.replace(/^ +| +$/g, '')) > 500) return null;
        detail = { note: d.note }; break;
      default: return null;
    }
    // PostgreSQL's jsonb text representation adds a space after separators.
    const jsonbText = JSON.stringify(detail).replace(/("(?:[^"\\]|\\.)*")|[:,]/g, (token, quoted) => quoted ? token : token + ' ');
    if (new TextEncoder().encode(jsonbText).byteLength > 1024) return null;
    events.push({ kind: e.kind, screen: e.screen, at: e.at, detail });
  }
  return { sessionId: input.sessionId, device: input.device, events };
}
