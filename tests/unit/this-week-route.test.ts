import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET } from '@/app/api/accounts/week/route';
import { OrderGatewayError } from '@/lib/order-gateway';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const today = '2026-12-11';
const visits = { today, rows: [{ customerId: id(1), customerName: 'Care Lab', town: 'Pune', nextVisitOn: '2026-12-08', lastVisitOn: null, visitedBy: 'sales@example.test' }], total: 1 };
const actions = { page: 1, pageSize: 50, total: 1, overdueCount: 0, rows: [{ actionId: id(11), customerId: id(2), customerName: 'Beta Lab', city: 'Pune', actionType: 'visit', detail: 'send quote', dueOn: '2026-12-12', overdue: false, constraintCategory: null, routeToDecider: null }] };
const windows = { rows: [], total: 0, openSignals: 0, page: 1, pageSize: 20, labAreas: [] };
const signals = { rows: [], total: 0, page: 1, pageSize: 20 };
const bySource: Record<string, unknown> = { get_week_visits: visits, get_my_actions: actions, instrument_windows: windows, instrument_signals: signals };
const get = () => GET();
type Body = { rows: Array<{ customerName: string; reason: string }>; partial: string[]; more: number };
const json = async (response: Response) => await response.json() as Body;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ email: 'sales@example.test' });
  mocks.session.mockResolvedValue({ email: 'sales@example.test', roles: ['sales'] });
  mocks.gateway.mockImplementation(async (_email: string, action: string) => bySource[action]);
});
describe('This week route', () => {
  it('calls all four sources in parallel for sales and merges them', async () => {
    const started: string[] = []; const release: Array<() => void> = [];
    mocks.gateway.mockImplementation((_email: string, action: string) => { started.push(action); return new Promise(resolve => release.push(() => resolve(bySource[action]))); });
    const pending = get();
    await vi.waitFor(() => expect(started).toHaveLength(4)); // all started before any resolves
    release.forEach(done => done());
    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(started.sort()).toEqual(['get_my_actions', 'get_week_visits', 'instrument_signals', 'instrument_windows']);
    const body = await json(response);
    expect(body).toMatchObject({ today, more: 0, partial: [] });
    expect(body.rows.map((row) => [row.customerName, row.reason])).toEqual([['Care Lab', 'visit_overdue'], ['Beta Lab', 'action_due']]);
    expect(mocks.gateway).toHaveBeenCalledWith('sales@example.test', 'get_week_visits', {});
    expect(JSON.stringify(body)).not.toMatch(/paise|visitedBy/i);
  });
  it('leaves out a failed source and reports it as partial', async () => {
    mocks.gateway.mockImplementation(async (_email: string, action: string) => { if (action === 'instrument_windows') throw new OrderGatewayError('down', 502); return bySource[action]; });
    const body = await json(await get());
    expect(body.partial).toEqual(['upgrades']);
    expect(body.rows).toHaveLength(2);
  });
  it('treats a malformed source response as a failed source', async () => {
    bySource.get_week_visits = { ...visits, rows: [{ ...visits.rows[0], lastOrderPaise: '5' }] };
    try { expect((await json(await get())).partial).toEqual(['visits']); } finally { bySource.get_week_visits = visits; }
  });
  it('returns 502 when every source fails', async () => {
    mocks.gateway.mockRejectedValue(new OrderGatewayError('down', 502));
    expect((await get()).status).toBe(502);
  });
  it('does not call the instrument or visit gateways for operations', async () => {
    mocks.session.mockResolvedValue({ email: 'ops@example.test', roles: ['operations'] });
    const body = await json(await get());
    expect(mocks.gateway.mock.calls.map(call => call[1])).toEqual(['get_my_actions']);
    expect(body.rows).toHaveLength(1);
    expect(body.partial).toEqual([]);
  });
  it('requires sign-in and an accounts role without calling any gateway', async () => {
    mocks.user.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
    mocks.session.mockResolvedValueOnce({ email: 'billing@example.test', roles: ['billing'] });
    expect((await get()).status).toBe(403);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
});
