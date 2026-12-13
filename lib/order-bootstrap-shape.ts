export function isOrderBootstrapShape(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const body = value as { orders?: unknown; snapshot?: unknown };
  if (!Array.isArray(body.orders)) return false;
  const snapshot = body.snapshot;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  return typeof (snapshot as { fetchedAt?: unknown }).fetchedAt === 'string';
}
