import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user })); vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async original => ({ ...await original<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET, POST } from '@/app/api/instrument-watch/route';
import { OrderGatewayError } from '@/lib/order-gateway';
const id = '11111111-1111-4111-8111-111111111111';
const get = (query: string) => GET(new Request(`http://localhost/api/instrument-watch?${query}`));
const post = (body: unknown) => POST(new Request('http://localhost/api/instrument-watch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ email: 'sales@example.test' }); mocks.session.mockResolvedValue({ email: 'sales@example.test', roles: ['sales'] }); mocks.gateway.mockResolvedValue({ ok: true }); });
describe('instrument watch route', () => {
  it('forwards each read view', async () => {
    expect((await get('view=windows&page=2')).status).toBe(200);
    expect(mocks.gateway).toHaveBeenLastCalledWith('sales@example.test', 'instrument_windows', { page: 2 });
    await get('view=signals');
    expect(mocks.gateway).toHaveBeenLastCalledWith('sales@example.test', 'instrument_signals', { page: 1 });
    await get(`view=lab&customerId=${id}`);
    expect(mocks.gateway).toHaveBeenLastCalledWith('sales@example.test', 'instrument_lab', { customerId: id });
    await get('view=areas&page=3&filter=HAEM&search=%20kit%20');
    expect(mocks.gateway).toHaveBeenLastCalledWith('sales@example.test', 'instrument_item_areas', { page: 3, filter: 'HAEM', search: 'kit' });
    await get('view=areas&filter=suggested');
    expect(mocks.gateway).toHaveBeenLastCalledWith('sales@example.test', 'instrument_item_areas', { page: 1, filter: 'suggested', search: null });
    await get('view=areas');
    expect(mocks.gateway).toHaveBeenLastCalledWith('sales@example.test', 'instrument_item_areas', { page: 1, filter: 'all', search: null });
    expect((await get('view=windows')).headers.get('cache-control')).toBe('private, no-store');
  });
  it.each([['save', 'instrument_save'], ['set_step', 'instrument_set_step'], ['resolve_signal', 'instrument_resolve_signal'], ['set_item_area', 'instrument_set_item_area']])('forwards %s', async (action, gatewayAction) => {
    const payload = { id, version: 1, note: 'Checked' };
    expect((await post({ action, ...payload })).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('sales@example.test', gatewayAction, payload);
  });
  it.each(['view=nothing', 'view=windows&page=0', 'view=windows&page=4001', 'view=signals&page=x', 'view=lab', 'view=lab&customerId=nope', 'view=areas&filter=haem', 'view=areas&filter=a%20b', `view=areas&search=${'x'.repeat(121)}`, ''])('rejects read %s before the gateway', async query => {
    expect((await get(query)).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('rejects unknown and read-only write actions', async () => {
    for (const body of [{ action: 'windows' }, { action: 'instrument_save' }, { action: '__proto__' }, {}, [], null]) expect((await post(body)).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('requires sign-in and an allowed role without calling the gateway', async () => {
    mocks.user.mockResolvedValueOnce(null);
    expect((await get('view=windows')).status).toBe(401);
    for (const role of ['operations', 'billing']) {
      mocks.session.mockResolvedValue({ email: 'staff@example.test', roles: [role] });
      expect((await get('view=windows')).status).toBe(403);
      expect((await post({ action: 'save' })).status).toBe(403);
    }
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('maps gateway errors', async () => {
    mocks.gateway.mockRejectedValueOnce(new OrderGatewayError('Instrument watch access required', 403));
    expect((await get('view=windows')).status).toBe(403);
    mocks.gateway.mockRejectedValueOnce(new OrderGatewayError('Dismissing needs a note', 400));
    const bad = await post({ action: 'resolve_signal', id });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Dismissing needs a note' });
    mocks.gateway.mockRejectedValueOnce(new OrderGatewayError('Instrument changed; reload and retry', 409));
    const conflict = await post({ action: 'save', id });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: 'Changed by someone else. Reload.' });
    mocks.gateway.mockRejectedValueOnce(new Error('boom'));
    expect((await get('view=windows')).status).toBe(502);
  });
});
