import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLetterheadIds, validateLetterheadIdsCommand } from '../../lib/letterhead-ids';

const mocks = vi.hoisted(() => ({ user: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/order-gateway', async importOriginal => ({
  ...await importOriginal<typeof import('../../lib/order-gateway')>(), callOrderGateway: mocks.gateway,
}));
import { GET, POST } from '../../app/api/letterhead/ids/route';

const ids = { dlNumber: 'KA-GL2-20B-301055/ 21B-301056', email: 'orders@example.com', version: 1, updatedAt: '2026-11-22T10:00:00+00:00' };
const payload = { idempotencyKey: '00000000-0000-0000-0000-000000000001', expectedVersion: 1, dlNumber: ids.dlNumber, email: ids.email };
const command = (p: unknown) => ({ action: 'set_letterhead_ids', payload: p });

describe('letterhead ids contract', () => {
  it('parses valid responses including empty ids', () => {
    expect(parseLetterheadIds(ids)).toEqual(ids);
    expect(parseLetterheadIds({ ...ids, dlNumber: '', email: '' }).email).toBe('');
  });
  it.each([{ extra: true }, { dlNumber: 42 }, { email: null }, { email: 'nope' }, { version: 0 }, { updatedAt: 'yesterday' }])('rejects invalid response %j', change => {
    expect(() => parseLetterheadIds({ ...ids, ...change })).toThrow('Invalid letterhead ids response');
  });
  it('trims ids and lower-cases email', () => {
    expect(validateLetterheadIdsCommand(command({ ...payload, dlNumber: ' ' + ids.dlNumber + ' ', email: ' Orders@Example.com ' }))).toEqual(command(payload));
    expect(validateLetterheadIdsCommand(command({ ...payload, dlNumber: ' ' + 'a'.repeat(120) + ' ', email: ' ' }))?.payload).toMatchObject({ dlNumber: 'a'.repeat(120), email: '' });
    expect(validateLetterheadIdsCommand(command({ ...payload, dlNumber: '😀'.repeat(120) }))).not.toBeNull();
  });
  it.each([{ email: 'nope' }, { email: 'a'.repeat(109) + '@example.com' }, { dlNumber: 'a'.repeat(121) },
    { extra: true }, { idempotencyKey: 'bad' }, { expectedVersion: 1.5 }, { expectedVersion: 2147483648 }, { dlNumber: null }])('rejects invalid command %j', change => {
    expect(validateLetterheadIdsCommand(command({ ...payload, ...change }))).toBeNull();
  });
  it('requires exact command and payload keys', () => {
    expect(validateLetterheadIdsCommand({ ...command(payload), extra: true })).toBeNull();
    const { email: _, ...missing } = payload;
    expect(validateLetterheadIdsCommand(command(missing))).toBeNull();
  });
});

describe('letterhead ids API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user.mockResolvedValue({ email: 'admin@example.com' });
    mocks.gateway.mockResolvedValue(ids);
  });
  it('parses GET results and disables caching', async () => {
    const response = await GET(new Request('https://example.com/api/letterhead/ids'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ids);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.gateway).toHaveBeenCalledWith('admin@example.com', 'get_letterhead_ids', {});
  });
  it('returns 502 for a malformed upstream response', async () => {
    mocks.gateway.mockResolvedValue({ ...ids, extra: true });
    expect((await GET(new Request('https://example.com/api/letterhead/ids'))).status).toBe(502);
  });
  it('requires sign-in and rejects GET query parameters', async () => {
    expect((await GET(new Request('https://example.com/api/letterhead/ids?extra=true'))).status).toBe(400);
    mocks.user.mockResolvedValue(null);
    expect((await GET(new Request('https://example.com/api/letterhead/ids'))).status).toBe(401);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('validates and normalizes POST payloads before forwarding', async () => {
    const request = (p: unknown) => new Request('https://example.com/api/letterhead/ids', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command(p)),
    });
    expect((await POST(request({ ...payload, email: 'nope' }))).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
    expect((await POST(request({ ...payload, email: ' Orders@Example.com ' }))).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('admin@example.com', 'set_letterhead_ids', payload);
  });
});
