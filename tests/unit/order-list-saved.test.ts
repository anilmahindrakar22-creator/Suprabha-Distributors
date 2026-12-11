import { describe, expect, it } from 'vitest';
import { readSavedOrderList, removeSavedOrderList, roleKeyOf, writeSavedOrderList } from '../../lib/order-list-saved';
import type { OrderBootstrap } from '../../lib/order-types';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const email = 'Staff@Example.test';
const key = 'stockflow-order-list-v1:staff%40example.test';
const bootstrap = {
  actor: { email, role: 'operations', roles: ['operations'] },
  snapshot: { company: 'Suprabha Test', fetchedAt: '2026-12-10T05:00:00.000Z', catalogVersion: 'v1', catalog: [{ tallyKey: 'K', item: 'Kit', group: 'G', closing: 1, active: true }], tallyInvoices: [{ id: 'inv' }] },
  customerVersion: 'c1',
  customers: [{ id: '1', name: 'City Lab' }],
  orders: [{ id: 'o1', orderNumber: 'SF-26-0001' }],
  operations: { awaitingConfirmation: 1 },
  pagination: { page: 1, pageCount: 1, pageSize: 20, total: 1 },
} as unknown as OrderBootstrap;

describe('saved order list', () => {
  it('round trips the list without directories', () => {
    const storage = memoryStorage();
    const now = new Date('2026-12-10T06:00:00.000Z');
    expect(writeSavedOrderList(storage, bootstrap, 'open', now)).toBe(true);
    const saved = readSavedOrderList(storage, 'staff@example.test', 'operations', 'open', now);
    expect(saved?.orders).toEqual(bootstrap.orders);
    expect(saved?.operations).toEqual(bootstrap.operations);
    expect(saved?.pagination).toEqual(bootstrap.pagination);
    expect(saved?.savedAt).toBe(now.toISOString());
    expect(saved?.snapshot).toEqual({ company: 'Suprabha Test', fetchedAt: '2026-12-10T05:00:00.000Z', catalog: [] });
    expect(saved?.customers).toEqual([]);
  });

  it('never stores catalog, customers or invoices', () => {
    const storage = memoryStorage();
    writeSavedOrderList(storage, bootstrap);
    const raw = storage.values.get(key) || '';
    expect(raw).not.toBe('');
    for (const name of ['catalog', 'customers', 'tallyInvoices', 'customerVersion', 'catalogVersion']) expect(raw).not.toContain(`"${name}"`);
  });

  it('returns null for a different email', () => {
    const storage = memoryStorage();
    writeSavedOrderList(storage, bootstrap);
    expect(readSavedOrderList(storage, 'other@example.test', 'operations')).toBeNull();
  });

  it('returns null and removes the entry for a different role set', () => {
    const storage = memoryStorage();
    writeSavedOrderList(storage, bootstrap);
    expect(readSavedOrderList(storage, email, 'operations,sales')).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('returns null when older than 7 days', () => {
    const storage = memoryStorage();
    writeSavedOrderList(storage, bootstrap, 'open', new Date('2026-12-01T00:00:00.000Z'));
    expect(readSavedOrderList(storage, email, 'operations', 'open', new Date('2026-12-08T00:00:01.000Z'))).toBeNull();
    expect(readSavedOrderList(storage, email, 'operations', 'open', new Date('2026-12-07T23:59:00.000Z'))).not.toBeNull();
  });

  it('returns null and removes corrupt or wrongly shaped data', () => {
    const storage = memoryStorage();
    storage.setItem(key, '{not json');
    expect(readSavedOrderList(storage, email, 'operations')).toBeNull();
    expect(storage.values.has(key)).toBe(false);
    storage.setItem(key, JSON.stringify({ schemaVersion: 1, actorEmail: 'staff@example.test', roleKey: 'operations', savedAt: new Date().toISOString(), list: { actor: bootstrap.actor, orders: 'x', operations: {}, snapshot: { company: 'c', fetchedAt: 'f' } } }));
    expect(readSavedOrderList(storage, email, 'operations')).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('does not return an open list for billing', () => {
    const storage = memoryStorage();
    writeSavedOrderList(storage, bootstrap);
    expect(readSavedOrderList(storage, email, 'operations', 'billing')).toBeNull();
    expect(storage.values.has(key)).toBe(true);
    writeSavedOrderList(storage, bootstrap, 'billing');
    expect(readSavedOrderList(storage, email, 'operations', 'billing')?.orders).toEqual(bootstrap.orders);
  });

  it('keeps no list on PIN-protected devices', () => {
    const storage = memoryStorage();
    storage.setItem('stockflow:encrypted-offline:v1', '1');
    expect(writeSavedOrderList(storage, bootstrap)).toBe(false);
    expect(storage.values.has(key)).toBe(false);
    storage.values.delete('stockflow:encrypted-offline:v1');
    writeSavedOrderList(storage, bootstrap);
    storage.setItem('stockflow:encrypted-offline:v1', '1');
    expect(readSavedOrderList(storage, email, 'operations')).toBeNull();
    expect(storage.values.has(key)).toBe(false);
  });

  it('reports a write failure', () => {
    const storage = { ...memoryStorage(), setItem: () => { throw new Error('quota'); } };
    expect(writeSavedOrderList(storage, bootstrap)).toBe(false);
  });

  it('removes the entry and builds sorted role keys', () => {
    const storage = memoryStorage();
    writeSavedOrderList(storage, bootstrap);
    removeSavedOrderList(storage, email);
    expect(storage.values.has(key)).toBe(false);
    expect(roleKeyOf(['sales', 'operations', 'sales'], 'sales')).toBe('operations,sales');
    expect(roleKeyOf([], 'billing')).toBe('billing');
    expect(roleKeyOf(undefined, 'billing')).toBe('billing');
  });
});
