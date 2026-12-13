export type GrowthAccountItem = { itemKey: string; itemName: string; previousNinetyPaise: number; lastNinetyPaise: number; lastBoughtOn?: string | null };
export type GrowthAccount = {
  linked: boolean;
  window: { from: string; to: string };
  months: string[];
  monthsPaise: number[];
  previousNinetyPaise: number;
  lastNinetyPaise: number;
  growing: GrowthAccountItem[];
  falling: GrowthAccountItem[];
  dataThrough: string | null;
};
type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Obj, k: string[]) => Object.keys(v).length === k.length && k.every(x => Object.hasOwn(v, x));
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);
export function parseGrowthAccount(raw: unknown): GrowthAccount {
  const invalid = (): never => { throw new Error('Malformed growth account response'); };
  if (!object(raw) || !keys(raw, ['linked', 'window', 'months', 'monthsPaise', 'previousNinetyPaise', 'lastNinetyPaise', 'growing', 'falling', 'dataThrough'])
    || typeof raw.linked !== 'boolean' || !object(raw.window) || !keys(raw.window, ['from', 'to'])
    || !date(raw.window.from) || !date(raw.window.to)
    || !Array.isArray(raw.months) || raw.months.length !== 12 || !raw.months.every(m => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m))
    || !Array.isArray(raw.monthsPaise) || raw.monthsPaise.length !== 12 || !raw.monthsPaise.every(integer)
    || !integer(raw.previousNinetyPaise) || !integer(raw.lastNinetyPaise) || (raw.dataThrough !== null && !date(raw.dataThrough))) return invalid();
  for (const list of [raw.growing, raw.falling]) {
    if (!Array.isArray(list) || list.length > 5) return invalid();
    for (const item of list) {
      if (!object(item) || !keys(item, ['itemKey', 'itemName', 'previousNinetyPaise', 'lastNinetyPaise', ...(Object.hasOwn(item, 'lastBoughtOn') ? ['lastBoughtOn'] : [])])
        || !text(item.itemKey) || !text(item.itemName) || !integer(item.previousNinetyPaise) || !integer(item.lastNinetyPaise)
        || (Object.hasOwn(item, 'lastBoughtOn') && item.lastBoughtOn !== null && !date(item.lastBoughtOn))) return invalid();
    }
  }
  return raw as GrowthAccount;
}
