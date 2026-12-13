import { describe, expect, it } from 'vitest';
import { readSavedToday, removeSavedToday, writeSavedToday } from '../../lib/today-saved';
import type { Today } from '../../lib/today';

function memoryStorage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
}

const email = 'Admin@Example.com';
const key = `stockflow-today-v1:${encodeURIComponent('admin@example.com')}`;
const now = '2026-12-10T09:00:00.000Z';
const today: Today = {
  policyVersion: 'today-v1', generatedAt: now, coverageCertified: true,
  unblock: { total: 1, rows: [{ type: 'approve_price', title: 'Apollo Clinic Lab', subtitle: '2 lines awaiting price approval', valuePaise: 4_800_000, approximate: true, since: now, rankReason: 'value_known', target: { kind: 'order', orderId: '11111111-1111-4111-8111-111111111111' } }] },
  grow: { total: 0, rows: [] },
};
const at = new Date(now);

describe('saved Today', () => {
  it('round-trips for the same account and role', () => {
    const storage = memoryStorage();
    expect(writeSavedToday(storage, email, 'administrator', today, at)).toBe(true);
    expect(storage.values.has(key)).toBe(true);
    expect(readSavedToday(storage, ' admin@example.com ', 'administrator', new Date(at.getTime() + 60_000))).toEqual({ today, savedAt: now });
  });

  it('removes the copy when the email or role changes', () => {
    const storage = memoryStorage();
    writeSavedToday(storage, email, 'administrator', today, at);
    expect(readSavedToday(storage, email, 'management', at)).toBeNull();
    expect(storage.values.has(key)).toBe(false);
    writeSavedToday(storage, email, 'administrator', today, at);
    storage.setItem(key, JSON.stringify({ ...JSON.parse(storage.getItem(key)!), actorEmail: 'other@example.com' }));
    expect(readSavedToday(storage, email, 'administrator', at)).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('removes a copy older than 24 hours', () => {
    const storage = memoryStorage();
    writeSavedToday(storage, email, 'administrator', today, at);
    expect(readSavedToday(storage, email, 'administrator', new Date(at.getTime() + 24 * 3_600_000 - 1))).not.toBeNull();
    expect(readSavedToday(storage, email, 'administrator', new Date(at.getTime() + 24 * 3_600_000 + 1))).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('writes nothing on a PIN-protected device and read removes any entry', () => {
    const storage = memoryStorage();
    storage.setItem('stockflow:encrypted-offline:v1', '{}');
    storage.setItem(key, 'stale');
    const blocked = storage;
    expect(writeSavedToday(blocked, email, 'administrator', today, at)).toBe(false);
    expect(readSavedToday(blocked, email, 'administrator', at)).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('removes corrupt JSON and objects Today rejects', () => {
    const storage = memoryStorage();
    storage.setItem(key, '{not json');
    expect(readSavedToday(storage, email, 'administrator', at)).toBeNull();
    expect(storage.values.has(key)).toBe(false);
    storage.setItem(key, JSON.stringify({ schemaVersion: 1, actorEmail: 'admin@example.com', roleKey: 'administrator', savedAt: now, today: { policyVersion: 'wrong' } }));
    expect(readSavedToday(storage, email, 'administrator', at)).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('removeSavedToday deletes the entry', () => {
    const storage = memoryStorage();
    writeSavedToday(storage, email, 'administrator', today, at);
    removeSavedToday(storage, email);
    expect(storage.values.has(key)).toBe(false);
  });
});
