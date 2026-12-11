import type { OrderBootstrap } from './order-types';
import { pinProtectedOfflineDevice } from './offline-order-drafts';

type SavedStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type SavedOrderList = {
  schemaVersion: 1;
  actorEmail: string;
  roleKey: string;
  status: string;
  savedAt: string;
  list: Pick<OrderBootstrap, 'actor' | 'orders' | 'operations' | 'pagination'> & { snapshot: { company: string; fetchedAt: string } };
};

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function normalize(email: string) {
  return email.trim().toLocaleLowerCase('en-IN');
}

function keyFor(email: string) {
  return `stockflow-order-list-v1:${encodeURIComponent(normalize(email))}`;
}

export function roleKeyOf(roles: readonly string[] | undefined, role: string) {
  const unique = [...new Set(roles && roles.length ? roles : [role])].sort();
  return unique.join(',');
}

export function removeSavedOrderList(storage: SavedStorage, actorEmail: string) {
  try {
    storage.removeItem(keyFor(actorEmail));
  } catch {
    // Storage may be unavailable; nothing to remove.
  }
}

export function writeSavedOrderList(storage: SavedStorage, bootstrap: OrderBootstrap, status = 'open', now = new Date()) {
  try {
    if (pinProtectedOfflineDevice(storage)) return false;
    const saved: SavedOrderList = {
      schemaVersion: 1,
      actorEmail: normalize(bootstrap.actor.email),
      roleKey: roleKeyOf(bootstrap.actor.roles, bootstrap.actor.role),
      status,
      savedAt: now.toISOString(),
      list: {
        actor: bootstrap.actor,
        orders: bootstrap.orders,
        operations: bootstrap.operations,
        pagination: bootstrap.pagination,
        snapshot: { company: bootstrap.snapshot.company, fetchedAt: bootstrap.snapshot.fetchedAt },
      },
    };
    storage.setItem(keyFor(bootstrap.actor.email), JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

export function readSavedOrderList(
  storage: SavedStorage,
  actorEmail: string,
  roleKey: string,
  status = 'open',
  now = new Date(),
): (OrderBootstrap & { savedAt: string }) | null {
  const key = keyFor(actorEmail);
  try {
    if (pinProtectedOfflineDevice(storage)) {
      storage.removeItem(key);
      return null;
    }
    const raw = storage.getItem(key);
    if (!raw) return null;
    let parsed: Partial<SavedOrderList> | null = null;
    try {
      parsed = JSON.parse(raw) as Partial<SavedOrderList>;
    } catch {
      storage.removeItem(key);
      return null;
    }
    const list = parsed?.list;
    const savedTime = typeof parsed?.savedAt === 'string' ? Date.parse(parsed.savedAt) : Number.NaN;
    const valid = Boolean(parsed)
      && parsed!.schemaVersion === 1
      && typeof parsed!.actorEmail === 'string'
      && typeof parsed!.roleKey === 'string'
      && Number.isFinite(savedTime)
      && Boolean(list)
      && Array.isArray(list!.orders)
      && Boolean(list!.operations) && typeof list!.operations === 'object' && !Array.isArray(list!.operations)
      && Boolean(list!.actor) && typeof list!.actor.email === 'string'
      && Boolean(list!.snapshot) && typeof list!.snapshot.company === 'string' && typeof list!.snapshot.fetchedAt === 'string';
    if (!valid) {
      storage.removeItem(key);
      return null;
    }
    if (normalize(parsed!.actorEmail!) !== normalize(actorEmail) || parsed!.roleKey !== roleKey) {
      storage.removeItem(key);
      return null;
    }
    if ((typeof parsed!.status === 'string' ? parsed!.status : 'open') !== status) return null;
    if (now.getTime() - savedTime > MAX_AGE_MS) return null;
    return {
      actor: list!.actor,
      orders: list!.orders,
      operations: list!.operations,
      pagination: list!.pagination,
      snapshot: { company: list!.snapshot.company, fetchedAt: list!.snapshot.fetchedAt, catalog: [] },
      customers: [],
      savedAt: parsed!.savedAt!,
    };
  } catch {
    return null;
  }
}
