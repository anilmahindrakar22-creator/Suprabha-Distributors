export type LetterheadIds = { dlNumber: string; email: string; version: number; updatedAt: string };
export const LETTERHEAD_EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2147483647;
const validText = (v: unknown): v is string => typeof v === 'string' && Array.from(v).length <= 120;
const validEmail = (v: unknown): v is string => validText(v) && (v === '' || LETTERHEAD_EMAIL_PATTERN.test(v));

export function parseLetterheadIds(value: unknown): LetterheadIds {
  if (!record(value) || !exact(value, ['dlNumber', 'email', 'version', 'updatedAt']) ||
    !validText(value.dlNumber) || !validEmail(value.email) || !positive(value.version) ||
    typeof value.updatedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value.updatedAt) ||
    !Number.isFinite(Date.parse(value.updatedAt))) throw new Error('Invalid letterhead ids response');
  return { dlNumber: value.dlNumber, email: value.email, version: value.version, updatedAt: value.updatedAt };
}

type Payload = Pick<LetterheadIds, 'dlNumber' | 'email'> & { idempotencyKey: string; expectedVersion: number };
export function validateLetterheadIdsCommand(value: unknown): { action: 'set_letterhead_ids'; payload: Payload } | null {
  if (!record(value) || !exact(value, ['action', 'payload']) || value.action !== 'set_letterhead_ids' || !record(value.payload)) return null;
  const p = value.payload;
  if (!exact(p, ['idempotencyKey', 'expectedVersion', 'dlNumber', 'email']) || typeof p.idempotencyKey !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.idempotencyKey) ||
    !positive(p.expectedVersion) || typeof p.dlNumber !== 'string' || typeof p.email !== 'string') return null;
  const dlNumber = p.dlNumber.trim();
  const email = p.email.trim().toLowerCase();
  if (!validText(dlNumber) || !validEmail(email)) return null;
  return { action: 'set_letterhead_ids', payload: { idempotencyKey: p.idempotencyKey, expectedVersion: p.expectedVersion, dlNumber, email } };
}
