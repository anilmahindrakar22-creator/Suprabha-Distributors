import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderKpiInput } from '../../lib/order-kpi';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async original => ({ ...await original<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET } from '../../app/api/order-kpi/route';
import { OrderGatewayError } from '../../lib/order-gateway';
const input: OrderKpiInput = { pilotStart: '2026-12-15T18:30:00Z', asOf: '2026-12-17T12:00:00Z', orders: [{ customerName: 'Private customer', orderNumber: 'PRIVATE-ORDER', tallyInvoiceNumber: 'PRIVATE-INVOICE', createdAt: '2026-12-16T03:00:00Z', status: 'packed', lines: [], events: [] }] };
describe('KPI route', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ email: 'actor@example.test' }); mocks.session.mockResolvedValue({ email: 'actor@example.test', roles: ['administrator'] }); mocks.gateway.mockResolvedValue(input); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it('requires sign in', async () => { mocks.user.mockResolvedValue(null); expect((await GET()).status).toBe(401); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it.each(['sales', 'billing', 'warehouse', 'accounts', 'viewer'])('denies %s without reading data', async role => { mocks.session.mockResolvedValue({ roles: [role] }); const response = await GET(); expect(response.status).toBe(403); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it('denies missing sessions', async () => { mocks.session.mockResolvedValue(null); expect((await GET()).status).toBe(403); });
  it.each(['administrator', 'management', 'operations'])('returns aggregates only to %s', async role => {
    mocks.session.mockResolvedValue({ email: 'actor@example.test', roles: [role] });
    const response = await GET(); expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.text();
    for (const privateValue of ['customerName', 'orderNumber', 'tallyInvoiceNumber', 'Private customer', 'PRIVATE-ORDER', 'PRIVATE-INVOICE']) expect(body).not.toContain(privateValue);
    expect(JSON.parse(body).cohort.orders).toBe(1);
    expect(JSON.parse(body)).toMatchObject({
      balancesWaiting: { count: 0, oldestDays: null },
      orderToFirstDispatch: { sample: 0, speedBands: [
        { band: 'under_4h', orders: 0 }, { band: 'under_24h', orders: 0 },
        { band: 'under_48h', orders: 0 }, { band: 'over_48h', orders: 0 },
      ] },
      orderFill: { evidenceMissing: 1, lines: { denominator: 0 }, averageLinePercent: null },
      sameDayDispatch: { denominator: 0, percent: null }, reworkByStep: [],
      perDay: [{ day: '2026-12-16', placed: 1, dispatched: 0 }, { day: '2026-12-17', placed: 0, dispatched: 0 }],
    });
    expect(body).not.toMatch(/"[^"\n]*(?:price|cost|amount|margin|gp)[^"\n]*"\s*:/i);
    expect(mocks.gateway).toHaveBeenCalledWith('actor@example.test', 'get_order_kpi_report', {}, 15_000);
  });
  it.each([400, 403, 409, 429, 502, 503])('hides gateway details with status %s', async status => { mocks.gateway.mockRejectedValue(new OrderGatewayError('Private customer PRIVATE-INVOICE', status)); const response = await GET(); expect(response.status).toBe(status); expect(await response.json()).toEqual({ error: 'KPIs could not be loaded.' }); });
  it('maps timeout to 503', async () => { mocks.gateway.mockRejectedValue(new DOMException('private', 'TimeoutError')); const response = await GET(); expect(response.status).toBe(503); expect(await response.json()).toEqual({ error: 'KPIs could not be loaded.' }); });
  it('rejects invalid input generically', async () => { mocks.gateway.mockResolvedValue({}); expect((await GET()).status).toBe(502); });
  it('uses default and overridden AbortSignals in the real gateway', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://database.example.test'); vi.stubEnv('STOCKFLOW_ORDER_GATEWAY_KEY', 'test-key');
    const fetcher = vi.fn().mockImplementation(async () => Response.json(input)); vi.stubGlobal('fetch', fetcher);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const actual = await vi.importActual<typeof import('../../lib/order-gateway')>('../../lib/order-gateway');
    await actual.callOrderGateway('actor@example.test', 'get_order_kpi_report', {});
    expect(timeout).toHaveBeenLastCalledWith(30_000);
    await actual.callOrderGateway('actor@example.test', 'get_order_kpi_report', {}, 15_000);
    expect(timeout).toHaveBeenLastCalledWith(15_000);
    expect(fetcher.mock.calls[1][1].signal).toBeInstanceOf(AbortSignal);
  });
});
