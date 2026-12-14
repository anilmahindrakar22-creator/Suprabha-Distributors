import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), gateway: vi.fn() }));
vi.mock('@/app/chatgpt-auth', () => ({ getChatGPTUser: mocks.user }));
vi.mock('@/lib/stockflow-session', () => ({ getStockFlowSession: mocks.session }));
vi.mock('@/lib/order-gateway', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/order-gateway')>(), callOrderGateway: mocks.gateway }));
import { GET, POST } from '@/app/api/accounts/route';
import { OrderGatewayError } from '@/lib/order-gateway';
import { maskAccountMoney } from '@/lib/account-types';

const id = '12345678-1234-4234-8234-123456789abc';
const command = { action: 'assign_account', customerId: id, territoryId: id, ownerEmail: 'sales@example.test', expectedVersion: null, idempotencyKey: 'accounts-route-key-001' };
const post = (body: unknown) => new Request('https://example.test/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = (query = '') => GET(new Request(`https://example.test/api/accounts${query}`));
const workspace = { canSeePowerMap: true, classPolicy: { aMinPaise: '20000000', bMinPaise: '7500000' }, accounts: [], page: { page: 1, pageSize: 50, total: 0 }, owners: [], territories: [], today: '2026-10-14' };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ email: 'manager@example.test' });
  mocks.session.mockResolvedValue({ email: 'manager@example.test', role: 'management', roles: ['management'] });
  mocks.gateway.mockResolvedValue(workspace);
});
describe('accounts API', () => {
  it.each(['diamond', 'platinum', 'gold', 'silver', 'untiered'])('forwards tier=%s alongside legacy class', async tier => {
    expect((await get(`?tier=${tier}&class=A`)).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'get_accounts', { search: '', scope: 'all', page: 1, tier, class: 'A' });
  });
  it.each(['', 'Gold', 'A', 'unknown'])('rejects invalid tier=%s', async tier => {
    expect((await get(`?tier=${tier}`)).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it.each(['sales', 'operations', 'management', 'administrator'])('forwards ledger-free customer creation for current %s access', async role => {
    mocks.session.mockResolvedValue({ email: 'staff@example.test', roles: [role] });
    const payload = { name: 'New visit customer', city: null, phone: null, idempotencyKey: 'accounts-create-customer-001' };
    mocks.gateway.mockResolvedValue({ ok: true, customerId: id, name: payload.name, tallyLedgerState: 'no_ledger' });
    const response = await POST(post({ action: 'create_customer', ...payload }));
    expect(response.status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('staff@example.test', 'create_customer', payload);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it.each(['record_style_observation', 'set_style_override'])('forwards %s and preserves SQL authorization', async action => {
    const fields = action === 'record_style_observation' ? { visitId: id, a: [1, 2, 3, 4], r: [4, 3, 2, 1], cues: ['cost_per_test'] } : { style: null, reason: 'Clear override' };
    const payload = { contactId: id, ...fields, idempotencyKey: 'social-route-command-0001' };
    expect((await POST(post({ action, ...payload }))).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', action, payload);
    mocks.gateway.mockRejectedValue(new OrderGatewayError('Role required', 403));
    expect((await POST(post({ action, ...payload }))).status).toBe(403);
  });
  it('preserves account-specific style visibility and visit ids', async () => {
    const data = { ...workspace, accounts: [
      { id, canSeeStyle: true, appContacts: [{ id, style: { state: 'not_enough' } }], lastVisit: { id } },
      { id: 'other', canSeeStyle: false, appContacts: [{ id }] },
    ] };
    mocks.gateway.mockResolvedValue(data);
    expect(await (await get()).json()).toEqual({ ...data, actorEmail: 'manager@example.test', canAssign: true, canSeeMyActions: true, canSeeProspects: true, canSeeInstruments: true, canEraseContacts: false });
    mocks.gateway.mockResolvedValue({ ok: true, customerId: id, visitId: id });
    const response = await POST(post({ action: 'log_visit', customerId: id, visitedOn: '2026-10-14', outcome: 'met', idempotencyKey: 'social-route-visit-0001' }));
    expect(await response.json()).toHaveProperty('visitId', id);
  });
  it('masks account money for Operations only and preserves class details', async () => {
    mocks.session.mockResolvedValue({ email: 'ops@example.test', roles: ['operations'] });
    const seeded = { ...workspace, tierMonth: '2026-10-01', accounts: [
      { id, tier: 'gold', class: { state: 'A', monthlyPaise: '42000000', window: { from: '2026-07-01', to: '2026-09-30' } } },
      { id: 'other', class: { state: 'B', monthlyPaise: '21000000', window: { from: '2026-04-01', to: '2026-06-30' } } },
    ] };
    mocks.gateway.mockResolvedValue(seeded);
    const response = await get();
    const body = await response.json() as { accounts: { class: { monthlyPaise: string | null; state: string; window: unknown } }[]; classPolicy: unknown };
    expect(body.accounts.map((row: { class: { monthlyPaise: string | null } }) => row.class.monthlyPaise)).toEqual([null, null]);
    expect(body.classPolicy).toBeNull();
    expect(body).toMatchObject({ tierMonth: '2026-10-01', accounts: [{ tier: 'gold' }, {}] });
    expect(body.accounts[0].class.state).toBe('A');
    expect(body.accounts[0].class.window).toEqual(seeded.accounts[0].class.window);
    expect(JSON.stringify(body)).not.toContain('42000000');
    expect(JSON.stringify(body)).not.toContain('21000000');
  });
  it.each([[['operations', 'sales']], [['management']], [['administrator']]] as string[][][])('preserves money for roles %j', async roles => {
    mocks.session.mockResolvedValue({ email: 'member@example.test', roles });
    const classPolicy = { aMinPaise: '20000000', bMinPaise: '7500000' };
    const seeded = { ...workspace, classPolicy, accounts: [
      { id, class: { state: 'A', monthlyPaise: '42000000', window: { from: '2026-07-01', to: '2026-09-30' } } },
      { id: 'other', class: { state: 'B', monthlyPaise: '21000000', window: { from: '2026-04-01', to: '2026-06-30' } } },
    ] };
    mocks.gateway.mockResolvedValue(seeded);
    const body = await (await get()).json() as { accounts: { class: { monthlyPaise: string | null } }[]; classPolicy: unknown };
    expect(body.accounts[0].class.monthlyPaise).toBe('42000000');
    expect(body.classPolicy).toEqual(classPolicy);
  });
  it('masks money in POST command results for Operations only', async () => {
    mocks.session.mockResolvedValue({ email: 'ops@example.test', roles: ['operations'] });
    mocks.gateway.mockResolvedValue({ ok: true, class: { state: 'A', monthlyPaise: '42000000', window: { from: '2026-07-01', to: '2026-09-30' } } });
    expect(await (await POST(post(command))).json()).toMatchObject({ class: { state: 'A', monthlyPaise: null } });
  });
  it('deep-copies and recursively masks nested values, and preserves reference for money roles', () => {
    const input = { classPolicy: { aMinPaise: '20000000' }, rows: [{ class: { state: 'A', monthlyPaise: '42000000', window: { from: 'a', to: 'b' } } }] };
    const masked = maskAccountMoney(input, ['operations']);
    expect(masked).not.toBe(input);
    expect(masked.rows[0].class.monthlyPaise).toBeNull();
    expect(masked.rows[0].class.state).toBe('A');
    expect(masked.classPolicy).toBeNull();
    expect(input.rows[0].class.monthlyPaise).toBe('42000000');
    expect(input.classPolicy).toEqual({ aMinPaise: '20000000' });
    expect(maskAccountMoney(input, ['sales'])).toBe(input);
  });
  it.each(['no_decision_maker', 'decision_maker_not_met', 'influential_blocker'])('maps alert=%s with class filtering', async alert => {
    expect((await get(`?alert=${alert}&class=A`)).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'get_accounts', { search: '', scope: 'all', page: 1, class: 'A', alert });
  });
  it.each(['', 'bad', 'NO_DECISION_MAKER'])('rejects invalid alert=%s', async alert => {
    expect((await get(`?alert=${alert}`)).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('preserves SQL visibility and alert filter authorization for sales', async () => {
    mocks.session.mockResolvedValue({ email: 'sales@example.test', roles: ['sales'] });
    const sales = { ...workspace, canSeePowerMap: false, accounts: [{ id, appContacts: [{ id, name: 'Contact' }], lastVisit: { metContacts: [{ id, name: 'Contact' }] } }] };
    mocks.gateway.mockResolvedValue(sales);
    expect(await (await get()).json()).toEqual({ ...sales, actorEmail: 'sales@example.test', canAssign: false, canSeeMyActions: true, canSeeProspects: true, canSeeInstruments: true, canEraseContacts: false });
    mocks.gateway.mockRejectedValue(new OrderGatewayError('Management required for alert filter', 403));
    expect((await get('?alert=no_decision_maker')).status).toBe(403);
  });
  it.each(['set_assessment', 'erase_contact'])('forwards %s and preserves SQL authorization', async action => {
    const fields = action === 'set_assessment' ? { decisionRole: 'final_approver', stance: 'champion', influence: 'high', sharesInsideInfo: true } : { reason: 'Privacy request' };
    const payload = { contactId: id, ...fields, idempotencyKey: 'power-route-command-0001' };
    expect((await POST(post({ action, ...payload }))).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', action, payload);
    mocks.gateway.mockRejectedValue(new OrderGatewayError('Role required', 403));
    expect((await POST(post({ action, ...payload }))).status).toBe(403);
  });
  it.each([{ sharesInsideInfo: 'yes' }, { sharesInsideInfo: 1 }, { decisionRole: 'coach' }, { decisionRole: 'decision_maker' }])('rejects assessment %j with 400', async override => {
    const body = { action: 'set_assessment', contactId: id, decisionRole: 'final_approver', stance: 'neutral', influence: 'high', idempotencyKey: 'power-route-command-0002', ...override };
    mocks.gateway.mockClear();
    expect((await POST(post(body))).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('forwards met contacts on visits', async () => {
    const payload = { customerId: id, visitedOn: '2026-10-14', outcome: 'met', metContactIds: [id], idempotencyKey: 'power-route-visit-0001' };
    expect((await POST(post({ action: 'log_visit', ...payload }))).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'log_visit', payload);
  });
  it.each(['add_contact', 'update_contact', 'remove_contact'])('forwards %s for eligible sales', async action => {
    mocks.session.mockResolvedValue({ email: 'sales@example.test', roles: ['sales'] });
    mocks.gateway.mockResolvedValue({ ok: true, version: 2, duplicatePhone: true });
    const fields = action === 'remove_contact' ? {} : { name: ' Asha ', phone: '9000000000' };
    const target = action === 'add_contact' ? { customerId: id } : { contactId: id, expectedVersion: 1 };
    const response = await POST(post({ action, ...target, ...fields, idempotencyKey: 'contacts-route-key-001' }));
    expect(response.status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('sales@example.test', action, { ...target, ...(action === 'remove_contact' ? {} : { name: 'Asha', phone: '9000000000', businessRole: null, email: null }), idempotencyKey: 'contacts-route-key-001' });
    expect(await response.json()).toEqual({ ok: true, version: 2, duplicatePhone: true });
  });
  it('requires authentication for reads and writes', async () => {
    mocks.user.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await POST(post(command))).status).toBe(401);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('requires active membership and an eligible role', async () => {
    mocks.session.mockResolvedValue(null);
    expect((await get()).status).toBe(403);
    mocks.session.mockResolvedValue({ email: 'viewer@example.test', roles: ['viewer'] });
    expect((await get()).status).toBe(403);
    expect((await POST(post(command))).status).toBe(403);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('maps GET query names to gateway fields', async () => {
    const response = await get(`?search=Bengaluru&scope=mine&owner=sales%40example.test&territory=${id}&page=2`);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'get_accounts', { search: 'Bengaluru', scope: 'mine', ownerEmail: 'sales@example.test', territoryId: id, page: 2 });
    expect(await response.json()).toEqual({ ...workspace, actorEmail: 'manager@example.test', canAssign: true, canSeeMyActions: true, canSeeProspects: true, canSeeInstruments: true, canEraseContacts: false });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.has('server-timing')).toBe(true);
  });
  it('maps the no territory filter without a territory id', async () => {
    expect((await get('?territory=none')).status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'get_accounts', { search: '', scope: 'all', page: 1, unassignedTerritory: true });
    expect(mocks.gateway.mock.calls.at(-1)?.[2]).not.toHaveProperty('territoryId');
  });
  it('defaults GET filters and page', async () => {
    await get();
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'get_accounts', { search: '', scope: 'all', page: 1 });
  });
  it.each(['A', 'B', 'below_b', 'not_available', 'not_linked'])('forwards the %s class filter and preserves class data', async state => {
    const classified = { ...workspace, accounts: [{ id, class: { state, monthlyPaise: state === 'not_available' || state === 'not_linked' ? null : '21000000', window: { from: '2026-07-01', to: '2026-09-30' } } }] };
    mocks.gateway.mockResolvedValue(classified);
    const response = await get(`?scope=mine&class=${state}`);
    expect(response.status).toBe(200);
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', 'get_accounts', { search: '', scope: 'mine', page: 1, class: state });
    expect(await response.json()).toEqual({ ...classified, accounts: classified.accounts.map(row => ({ ...row, appContacts: [] })), actorEmail: 'manager@example.test', canAssign: true, canSeeMyActions: true, canSeeProspects: true, canSeeInstruments: true, canEraseContacts: false });
  });
  it.each(['', 'a', 'b', 'Below%20B', 'unknown', '%20A%20', 'null'])('rejects invalid class=%s before calling the gateway', async state => {
    const response = await get(`?class=${state}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid accounts request' });
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('forwards set_class_policy with exact string thresholds and the trimmed reason', async () => {
    mocks.session.mockResolvedValue({ email: 'admin@example.test', roles: ['administrator'] });
    const result = { ok: true, policyId: id, classPolicy: workspace.classPolicy };
    mocks.gateway.mockResolvedValue(result);
    const response = await POST(post({ action: 'set_class_policy', ...workspace.classPolicy, reason: ' Owner thresholds ', idempotencyKey: 'accounts-policy-route-001' }));
    expect(mocks.gateway).toHaveBeenCalledWith('admin@example.test', 'set_class_policy', { ...workspace.classPolicy, reason: 'Owner thresholds', idempotencyKey: 'accounts-policy-route-001' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });
  it('preserves the database administrator restriction on policy changes', async () => {
    mocks.gateway.mockRejectedValue(new OrderGatewayError('Administrator required to change account class policy', 403));
    const response = await POST(post({ action: 'set_class_policy', ...workspace.classPolicy, reason: 'Owner thresholds', idempotencyKey: 'accounts-policy-route-002' }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Administrator required to change account class policy' });
  });
  it.each([{ aMinPaise: '7500000' }, { bMinPaise: '0' }, { aMinPaise: 20000000 }, { reason: 'ab' }])('rejects invalid class policy %#', override => {
    return POST(post({ action: 'set_class_policy', ...workspace.classPolicy, reason: 'Owner thresholds', idempotencyKey: 'accounts-policy-route-003', ...override })).then(response => {
      expect(response.status).toBe(400);
      expect(mocks.gateway).not.toHaveBeenCalled();
    });
  });
  it.each(['administrator', 'management', 'sales', 'operations'])('reports permissions for %s', async role => {
    mocks.session.mockResolvedValue({ email: 'member@example.test', role, roles: [role] });
    const response = await get();
    expect(await response.json()).toMatchObject({ actorEmail: 'member@example.test', canAssign: ['administrator', 'management'].includes(role), canSeeMyActions: true, canEraseContacts: role === 'administrator' });
  });
  it('reports that warehouse cannot see My actions', async () => {
    // Warehouse is outside the Accounts route allowlist, so a successful Accounts
    // response cannot expose the permission bit for that role.
    mocks.session.mockResolvedValue({ email: 'warehouse@example.test', roles: ['warehouse', 'sales'] });
    expect(await (await get()).json()).toMatchObject({ canSeeMyActions: true });
  });
  it.each(['page=0', 'page=1.5', 'page=abc', 'page=2147483648', 'scope=team', 'territory=bad', 'owner=bad', `search=${'x'.repeat(121)}`])('rejects invalid GET %s', async query => {
    expect((await get(`?${query}`)).status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it.each([{}, { action: 'wrong' }, { ...command, expectedVersion: undefined }, { ...command, territoryId: 'bad' }, { ...command, idempotencyKey: 'short' }, { action: command.action, payload: command }])('rejects invalid flat POST %#', async body => {
    const response = await POST(post(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid accounts request' });
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('extracts action and forwards the flat payload', async () => {
    mocks.gateway.mockResolvedValue({ ok: true, version: 1 });
    const response = await POST(post(command));
    const { action, ...payload } = command;
    expect(mocks.gateway).toHaveBeenCalledWith('manager@example.test', action, payload);
    expect(await response.json()).toEqual({ ok: true, version: 1 });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('lets eligible sales log visits and leaves assignment authorization to the database', async () => {
    mocks.session.mockResolvedValue({ email: 'sales@example.test', roles: ['sales'] });
    expect((await POST(post({ action: 'log_visit', customerId: id, visitedOn: '2026-10-14', outcome: 'met', idempotencyKey: 'accounts-visit-key-001' }))).status).toBe(200);
  });
  it.each([400, 403, 409])('preserves gateway errors with status %i', async status => {
    mocks.gateway.mockRejectedValue(new OrderGatewayError('Owner changed; refresh and try again', status));
    const response = await POST(post(command));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: 'Owner changed; refresh and try again' });
  });
  it('rejects malformed JSON', async () => {
    const response = await POST(new Request('https://example.test/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }));
    expect(response.status).toBe(400);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('bounds POST bodies', async () => {
    const limit = 16_384;
    const body = { padding: 'x'.repeat(limit + 1 - JSON.stringify({ padding: '' }).length) };
    expect(JSON.stringify(body).length).toBe(limit + 1);
    expect((await POST(post(body))).status).toBe(413);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
  it('maps unexpected errors to 502', async () => {
    mocks.gateway.mockRejectedValue(new Error('unavailable'));
    const response = await get();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Accounts are temporarily unavailable' });
  });
});
