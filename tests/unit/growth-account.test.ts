import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseGrowthAccount } from '@/lib/growth-account';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async original => ({ ...await original<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET, POST } from '@/app/api/growth/account/route';
const customerId = '12345678-1234-1234-1234-123456789abc';
const item = { itemKey: 'x', itemName: 'X', previousNinetyPaise: -10, lastNinetyPaise: 100 };
const body = () => ({ linked: true, window: { from: '2025-11-01', to: '2026-11-01' },
  months: ['2025-11', '2025-12', ...Array.from({ length: 10 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)],
  monthsPaise: Array(12).fill(0), previousNinetyPaise: -10, lastNinetyPaise: 100, growing: [item], falling: [], dataThrough: '2026-11-15' });
const request = (query = `customer=${customerId}`) => GET(new Request(`https://app.test/api/growth/account?${query}`));
beforeEach(() => {
  vi.clearAllMocks(); mocks.user.mockResolvedValue({ email: 'manager@test.local' });
  mocks.session.mockResolvedValue({ email: 'manager@test.local', roles: ['management'] }); mocks.gateway.mockResolvedValue(body());
});
describe('account parser', () => {
  it('accepts the contract including negative paise', () => expect(parseGrowthAccount(body())).toEqual(body()));
  it.each(['2026-11-15', null])('accepts lastBoughtOn %s in both item lists', lastBoughtOn => {
    const raw = { ...body(), growing: [{ ...item, lastBoughtOn }], falling: [{ ...item, lastBoughtOn }] };
    expect(parseGrowthAccount(raw)).toEqual(raw);
  });
  it('accepts older items without lastBoughtOn in both lists', () => {
    const raw = { ...body(), falling: [item] };
    expect(parseGrowthAccount(raw)).toEqual(raw);
  });
  it.each(['2026-02-30', '2026-13-01', '2026-1-01', 'yesterday', 123, undefined])('rejects invalid lastBoughtOn %s in either list', lastBoughtOn => {
    for (const list of ['growing', 'falling']) {
      expect(() => parseGrowthAccount({ ...body(), [list]: [{ ...item, lastBoughtOn }] })).toThrow();
    }
  });
  it.each([
    { ...body(), months: body().months.slice(1) }, { ...body(), monthsPaise: Array(11).fill(0) },
    { ...body(), lastNinetyPaise: 0.5 }, { ...body(), growing: Array(6).fill(item) },
    { ...body(), dataThrough: '2026-02-30' }, { ...body(), lastNinetyPaise: Number.MAX_SAFE_INTEGER + 1 },
    { ...body(), growing: [{ ...item, itemName: '' }] }, { ...body(), extra: true },
  ])('rejects malformed reply %#', raw => expect(() => parseGrowthAccount(raw)).toThrow());
});
describe('account route', () => {
  it('requires authentication', async () => { mocks.user.mockResolvedValue(null); expect((await request()).status).toBe(401); });
  it.each(['sales', 'operations'])('denies %s', async role => {
    mocks.session.mockResolvedValue({ email: 's@test.local', roles: [role] }); expect((await request()).status).toBe(403); expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it.each(['', 'customer=x', `customer=${customerId}&extra=x`, `customer=${customerId}&customer=${customerId}`])('rejects %s', async query => {
    const r = await request(query); expect(r.status).toBe(400); expect(await r.json()).toEqual({ error: 'Invalid growth account parameters' }); expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it.each(['management', 'administrator'])('serves %s', async role => {
    mocks.session.mockResolvedValue({ email: 'manager@test.local', roles: [role] });
    const r = await request(); expect(r.status).toBe(200); expect(await r.json()).toEqual(body());
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.gateway).toHaveBeenCalledWith('manager@test.local', 'get_growth_account', { customerId });
  });
  it('returns 502 for malformed data', async () => { mocks.gateway.mockResolvedValue({}); expect((await request()).status).toBe(502); });
  it('rejects POST', () => expect(POST().status).toBe(405));
});
