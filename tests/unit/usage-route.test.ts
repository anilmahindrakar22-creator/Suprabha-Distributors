import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', () => ({ callOrderGateway: mocks.gateway }));
import { POST } from '@/app/api/usage/route';
const batch = { sessionId: '00000000-0000-0000-0000-000000000001', device: 'phone', events: [{ kind: 'screen', screen: 'orders', at: '2026-12-14T06:30:00Z', detail: {} }] };
const request = (body = JSON.stringify(batch), headers: Record<string, string> = { 'content-type': 'text/plain' }) => POST(new Request('https://local/api/usage', { method: 'POST', headers, body }));
describe('usage route', () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.user.mockResolvedValue({ email: 'ops@test.local' }); mocks.session.mockResolvedValue({ email: 'ops@test.local', roles: ['operations'] }); mocks.gateway.mockResolvedValue({ accepted: 1 }); });
  it('requires sign-in', async () => { mocks.user.mockResolvedValue(null); expect((await request()).status).toBe(401); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it.each([null, { roles: [] }])('requires member roles %#', async session => { mocks.session.mockResolvedValue(session); expect((await request()).status).toBe(403); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it('denies a foreign origin before authentication', async () => { expect((await request(undefined, { origin: 'https://foreign' })).status).toBe(403); expect(mocks.user).not.toHaveBeenCalled(); });
  it('bounds actual bytes without a content length', async () => { expect((await request('é'.repeat(8193))).status).toBe(413); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it.each(['{', '{}'])('rejects invalid JSON or batch %s', async body => { const r = await request(body); expect(r.status).toBe(400); expect(await r.json()).toEqual({ error: 'Invalid usage batch' }); expect(mocks.gateway).not.toHaveBeenCalled(); });
  it('accepts an operations beacon as text/plain', async () => { const r = await request(); expect(r.status).toBe(204); expect(await r.text()).toBe(''); expect(r.headers.get('cache-control')).toBe('private, no-store'); expect(mocks.gateway).toHaveBeenCalledExactlyOnceWith('ops@test.local', 'record_usage', batch); });
  it('reports gateway failure', async () => { mocks.gateway.mockRejectedValue(new Error('offline')); expect((await request()).status).toBe(503); });
  it('reports when the gateway rejects all usage events', async () => { mocks.gateway.mockResolvedValue({ accepted: 0 }); expect((await request()).status).toBe(429); });
});
