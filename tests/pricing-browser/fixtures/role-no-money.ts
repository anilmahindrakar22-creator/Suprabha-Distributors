// These patterns must stay in sync with supabase/tests/role_money_sweep.sql.
export const OPERATIONS_MONEY_KEY = /paise|^rates?$|^rate[A-Z_]|price|amount|totalvalue|margin|^gp$|^gp[A-Z_]|[a-z_]gp$|cost|revenue|spend|discount|outstanding|recovery|investment|capital/i;
export const BILLING_MONEY_KEY = /cost|margin|^gp$|^gp[A-Z_]|[a-z_]gp$|revenue|recovery|investment|capital/i;

/** Preserve the server's keys, including nested array entries, but remove forbidden values. */
export function nullMoney<T>(value: T, key: RegExp): T {
  if (Array.isArray(value)) return value.map(entry => nullMoney(entry, key)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => {
      key.lastIndex = 0;
      return [name, key.test(name) ? null : nullMoney(entry, key)];
    })) as T;
  }
  return value;
}
