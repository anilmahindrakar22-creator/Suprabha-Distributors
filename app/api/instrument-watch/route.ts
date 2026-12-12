import { getChatGPTUser } from '@/app/chatgpt-auth';
import { getStockFlowSession } from '@/lib/stockflow-session';
import { hasAnyStockFlowRole } from '@/lib/user-types';
import { BoundedJsonRequestError, readBoundedJsonRequest } from '@/lib/bounded-json-request';
import { callOrderGateway, OrderGatewayError } from '@/lib/order-gateway';
import { instrumentWatchRoles } from '@/lib/instrument-watch';

// The database gateway is the authority on roles and territory. This route authenticates,
// forwards and maps errors; it adds no rules of its own.
const headers = { 'cache-control': 'private, no-store' };
const writeActions = { save: 'instrument_save', set_step: 'instrument_set_step', resolve_signal: 'instrument_resolve_signal', set_item_area: 'instrument_set_item_area' } as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class InvalidRequest extends Error {}
async function actor() {
  const user = await getChatGPTUser();
  if (!user) throw new OrderGatewayError('Sign in required', 401);
  const session = await getStockFlowSession(user.email);
  if (!session || !hasAnyStockFlowRole(session.roles, [...instrumentWatchRoles])) throw new OrderGatewayError('Instrument access required', 403);
  return session;
}
function page(value: string | null) {
  const number = value === null ? 1 : /^\d{1,4}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < 1 || number > 4000) throw new InvalidRequest('Invalid instruments request');
  return number;
}
// Item areas filter: all, suggested, none (no area) or one lab-area code such as HAEM.
function areaFilter(value: string | null) {
  if (value === null || value === '') return 'all';
  if (value === 'all' || value === 'suggested' || value === 'none' || /^[A-Z0-9_]{1,20}$/.test(value)) return value;
  throw new InvalidRequest('Invalid instruments request');
}
function areaSearch(value: string | null) {
  const text = value?.trim() ?? '';
  if (text.length > 120) throw new InvalidRequest('Invalid instruments request');
  return text === '' ? null : text;
}
function failure(error: unknown) {
  if (error instanceof OrderGatewayError && error.status === 409) return Response.json({ error: 'Changed by someone else. Reload.' }, { status: 409, headers });
  if (error instanceof OrderGatewayError || error instanceof BoundedJsonRequestError) return Response.json({ error: error.message }, { status: error.status, headers });
  if (error instanceof InvalidRequest) return Response.json({ error: error.message }, { status: 400, headers });
  return Response.json({ error: 'Instruments are temporarily unavailable' }, { status: 502, headers });
}
export async function GET(request: Request) {
  try {
    const session = await actor(); const params = new URL(request.url).searchParams; const view = params.get('view');
    let action: 'instrument_windows' | 'instrument_signals' | 'instrument_lab' | 'instrument_item_areas'; let payload: Record<string, unknown>;
    if (view === 'windows') { action = 'instrument_windows'; payload = { page: page(params.get('page')) }; }
    else if (view === 'signals') { action = 'instrument_signals'; payload = { page: page(params.get('page')) }; }
    else if (view === 'lab') {
      const customerId = params.get('customerId');
      if (!customerId || !uuid.test(customerId)) throw new InvalidRequest('Invalid instruments request');
      action = 'instrument_lab'; payload = { customerId };
    } else if (view === 'areas') { action = 'instrument_item_areas'; payload = { page: page(params.get('page')), filter: areaFilter(params.get('filter')), search: areaSearch(params.get('search')) }; }
    else throw new InvalidRequest('Invalid instruments request');
    return Response.json(await callOrderGateway(session.email, action, payload), { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    const session = await actor(); const input = await readBoundedJsonRequest(request, 16_384);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InvalidRequest('Invalid instruments request');
    const { action, ...payload } = input as Record<string, unknown>;
    if (typeof action !== 'string' || !Object.hasOwn(writeActions, action)) throw new InvalidRequest('Invalid instruments request');
    return Response.json(await callOrderGateway(session.email, writeActions[action as keyof typeof writeActions], payload), { headers });
  } catch (error) { return failure(error); }
}
