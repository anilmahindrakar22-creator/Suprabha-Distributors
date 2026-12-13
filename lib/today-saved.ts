import { parseToday, type Today } from './today';
import { pinProtectedOfflineDevice } from './offline-order-drafts';

type SavedStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type SavedTodayEntry = {
  schemaVersion: 1;
  actorEmail: string;
  roleKey: string;
  savedAt: string;
  today: Today;
};

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

function normalize(email: string) {
  return email.trim().toLocaleLowerCase('en-IN');
}

function keyFor(email: string) {
  return `stockflow-today-v1:${encodeURIComponent(normalize(email))}`;
}

export function removeSavedToday(storage: SavedStorage, actorEmail: string) {
  try {
    storage.removeItem(keyFor(actorEmail));
  } catch {
    // Storage may be unavailable; nothing to remove.
  }
}

export function writeSavedToday(storage: SavedStorage, actorEmail: string, roleKey: string, today: Today, now = new Date()) {
  try {
    if (pinProtectedOfflineDevice(storage)) return false;
    const saved: SavedTodayEntry = {
      schemaVersion: 1,
      actorEmail: normalize(actorEmail),
      roleKey,
      savedAt: now.toISOString(),
      today,
    };
    storage.setItem(keyFor(actorEmail), JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

export function readSavedToday(
  storage: SavedStorage,
  actorEmail: string,
  roleKey: string,
  now = new Date(),
): { today: Today; savedAt: string } | null {
  const key = keyFor(actorEmail);
  try {
    if (pinProtectedOfflineDevice(storage)) {
      storage.removeItem(key);
      return null;
    }
    const raw = storage.getItem(key);
    if (!raw) return null;
    let parsed: Partial<SavedTodayEntry> | null = null;
    try {
      parsed = JSON.parse(raw) as Partial<SavedTodayEntry>;
    } catch {
      storage.removeItem(key);
      return null;
    }
    const savedTime = typeof parsed?.savedAt === 'string' ? Date.parse(parsed.savedAt) : Number.NaN;
    const valid = Boolean(parsed)
      && typeof parsed === 'object'
      && parsed!.schemaVersion === 1
      && typeof parsed!.actorEmail === 'string'
      && typeof parsed!.roleKey === 'string'
      && Number.isFinite(savedTime)
      && Boolean(parsed!.today);
    if (!valid) {
      storage.removeItem(key);
      return null;
    }
    if (normalize(parsed!.actorEmail!) !== normalize(actorEmail) || parsed!.roleKey !== roleKey) {
      storage.removeItem(key);
      return null;
    }
    if (now.getTime() - savedTime > MAX_AGE_MS) {
      storage.removeItem(key);
      return null;
    }
    let today: Today | null = null;
    try {
      today = parseToday(parsed!.today);
    } catch {
      today = null;
    }
    if (!today) {
      storage.removeItem(key);
      return null;
    }
    return { today, savedAt: parsed!.savedAt! };
  } catch {
    return null;
  }
}
