import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeGoLive } from '../../lib/go-live-types';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET } from '@/app/api/go-live/route';
const valid = {
 weeks: ['2026-11-23','2026-11-16','2026-11-09','2026-11-02','2026-10-26'].map(weekStart => ({ weekStart, ordersEntered: 2, ordersLinkedToTally: 1, tallySaleInvoices: 0, visitsLogged: 3, activePeople: 1 })),
 people: [{ email: 'staff@example.test', roles: ['management'], actionsThisWeek: 4, ordersThisWeek: 2, visitsThisWeek: 3, lastActionAt: null }],
 membersByRole: { sales: 0, operations: 0, warehouse: 0, accounts: 0, billing: 0, management: 1, administrator: 0, viewer: 0 },
 generatedAt: '2026-11-26T00:00:00Z',
};
const daily = () => ({
  days: Array.from({ length: 14 }, (_, n) => ({ day: `2026-12-${String(16-n).padStart(2, '0')}`, activePeople: 2, ordersEntered: 3, ordersLinkedToTally: 1, visitsLogged: 6 })),
  people: [{ email: 'staff@example.test', actionsToday: 3, visitsToday: 3 }],
  labsSized: { total: 12, thisWeek: 3 }, generatedAt: '2026-12-16T06:30:00Z',
});
const validDaily = daily();
describe('go-live route', () => {
 beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ email: 'manager@example.test' }); mocks.session.mockResolvedValue({ email: 'manager@example.test', roles: ['management'] }); mocks.gateway.mockImplementation(async (_email, action) => action === 'get_go_live_daily' ? validDaily : valid); });
 const request = (query = '') => GET(new Request('https://local/api/go-live' + query));
 it('requires sign-in', async () => { mocks.user.mockResolvedValue(null); expect((await request()).status).toBe(401); expect(mocks.gateway).not.toHaveBeenCalled(); });
 it.each(['operations','sales','warehouse','accounts','billing','viewer'])('refuses %s', async role => { mocks.session.mockResolvedValue({ roles: [role] }); expect((await request()).status).toBe(403); expect(mocks.gateway).not.toHaveBeenCalled(); });
 it('rejects query parameters', async () => expect((await request('?x=1')).status).toBe(400));
 it.each(['management','administrator'])('returns normalized data for %s', async role => {
 mocks.session.mockResolvedValue({ email: 'manager@example.test', roles: [role] });
 const response = await request(); expect(response.status).toBe(200); expect(await response.json()).toEqual({ ...valid, daily: validDaily });
 expect(response.headers.get('cache-control')).toBe('private, no-store');
 expect(mocks.gateway).toHaveBeenCalledTimes(2);
 expect(mocks.gateway).toHaveBeenNthCalledWith(1,'manager@example.test','get_go_live',{});
 expect(mocks.gateway).toHaveBeenNthCalledWith(2,'manager@example.test','get_go_live_daily',{});
 });
 it('returns weekly data when the daily call rejects', async () => {
 mocks.gateway.mockImplementation(async (_email, action) => {
 if (action === 'get_go_live_daily') throw new Error('Daily unavailable');
 return valid;
 });
 const response = await request(); expect(response.status).toBe(200); expect(await response.json()).toEqual({ ...valid, daily: null });
 });
 it('returns weekly data when daily normalization fails', async () => {
 mocks.gateway.mockImplementation(async (_email, action) => action === 'get_go_live_daily' ? {} : valid);
 const response = await request(); expect(response.status).toBe(200); expect(await response.json()).toEqual({ ...valid, daily: null });
 });
 it('rejects bad gateway shape', async () => { mocks.gateway.mockResolvedValue({}); expect((await request()).status).toBe(502); });
 it.each([null, {}, { ...valid, extra: true }, { ...valid, weeks: [] }, { ...valid, people: [{ ...valid.people[0], actionsThisWeek: -1 }] }, { ...valid, generatedAt: 'bad' }])('strict normalization %#', body => expect(() => normalizeGoLive(body)).toThrow());
});
