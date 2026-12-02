import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeUsageSummary } from '../../lib/usage-summary-types';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET } from '@/app/api/usage/summary/route';
const at = '2026-12-14T00:00:00Z';
const valid = {
  days: 14, screens: [{ role: 'management', screen: 'accounts', opens: 1, people: 1 }],
  people: [{ email: 'manager@example.test', sessions: 1, screenOpens: 2, topScreens: ['accounts'], lastSeenAt: at }],
  devices: { phone: 1, desktop: 0 }, failedSearches: [{ screen: 'orders', text: 'missing', count: 1 }],
  errors: [{ path: '/api/orders', status: 500, count: 1, lastAt: at }],
  slow: [{ path: '/api/orders', count: 1, medianMs: 3500, maxMs: 4000 }],
  feedback: [{ email: 'manager@example.test', screen: 'accounts', note: 'Help', at }], generatedAt: at,
};
describe('usage summary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user.mockResolvedValue({ email: 'manager@example.test' });
    mocks.session.mockResolvedValue({ email: 'manager@example.test', roles: ['management'] });
    mocks.gateway.mockResolvedValue(valid);
  });
  const request = (query = '') => GET(new Request('https://local/api/usage/summary' + query));
  it('accepts a valid fixture', () => expect(normalizeUsageSummary(valid)).toEqual(valid));
  it('rejects extra and missing keys at every level', () => {
    for (const key of Object.keys(valid)) {
      const missing: Record<string, unknown> = { ...valid }; delete missing[key];
      expect(() => normalizeUsageSummary(missing)).toThrow();
    }
    expect(() => normalizeUsageSummary({ ...valid, extra: true })).toThrow();
    for (const key of ['screens', 'people', 'failedSearches', 'errors', 'slow', 'feedback'] as const) {
      const row = valid[key][0];
      expect(() => normalizeUsageSummary({ ...valid, [key]: [{ ...row, extra: true }] })).toThrow();
      const missing: Record<string, unknown> = { ...row }; delete missing[Object.keys(missing)[0]];
      expect(() => normalizeUsageSummary({ ...valid, [key]: [missing] })).toThrow();
    }
  });
  it('rejects negative counts and invalid timestamps', () => {
    expect(() => normalizeUsageSummary({ ...valid, devices: { phone: -1, desktop: 0 } })).toThrow();
    expect(() => normalizeUsageSummary({ ...valid, screens: [{ ...valid.screens[0], opens: -1 }] })).toThrow();
    expect(() => normalizeUsageSummary({ ...valid, generatedAt: 'yesterday' })).toThrow();
  });
  it('requires sign-in', async () => { mocks.user.mockResolvedValue(null); expect((await request()).status).toBe(401); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it('refuses operations', async () => { mocks.session.mockResolvedValue({ roles: ['operations'] }); expect((await request()).status).toBe(403); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it('rejects query parameters', async () => { expect((await request('?x=1')).status).toBe(400); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it.each(['management', 'administrator'])('returns normalized data for %s', async role => {
    mocks.session.mockResolvedValue({ email: 'manager@example.test', roles: [role] });
    const response = await request(); expect(response.status).toBe(200); expect(await response.json()).toEqual(valid);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.gateway).toHaveBeenCalledExactlyOnceWith('manager@example.test', 'get_usage_summary', {});
  });
  it('returns 502 for bad gateway data', async () => {
    mocks.gateway.mockResolvedValue({}); const response = await request();
    expect(response.status).toBe(502); expect(await response.json()).toEqual({ error: 'Usage view is temporarily unavailable' });
  });
});
