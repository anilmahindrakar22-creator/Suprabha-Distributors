import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { RequestGate, readBoundedJson, isApprovedGatewayKey } from '../../supabase/functions/stockflow-orders/request-gate';

const source = readFileSync(new URL('../../supabase/functions/stockflow-orders/index.ts', import.meta.url), 'utf8');
const javascript = ts.transpileModule(source.replace(/^import .*;\r?\n/gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const key = 'order-kpi-edge-test-key-000000000000000000';
function fixture() {
  let handler!: (request: Request) => Promise<Response>;
  const fetcher = vi.fn().mockResolvedValue(Response.json({ orders: [], tallyInvoices: null }));
  const values: Record<string, string> = {
    SUPABASE_URL: 'https://database.example.test',
    SUPABASE_SECRET_KEYS: '{"stockflowedge":"test-secret"}',
    STOCKFLOW_ORDER_GATEWAY_SHA256: createHash('sha256').update(key).digest('hex'),
  };
  const deno = { serve: (callback: typeof handler) => { handler = callback; }, env: { get: (name: string) => values[name] } };
  // Execute trusted repository Edge source with injected Deno/fetch test doubles.
  // oxlint-disable-next-line typescript/no-implied-eval
  new Function('Deno', 'fetch', 'RequestGate', 'readBoundedJson', 'isApprovedGatewayKey', javascript)(deno, fetcher, RequestGate, readBoundedJson, isApprovedGatewayKey);
  const send = (body: unknown = { actorEmail: 'operations@example.test', action: 'get_order_kpi_report', payload: {} }, gatewayKey = key) => handler(new Request('https://edge.test', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-order-gateway-key': gatewayKey }, body: JSON.stringify(body),
  }));
  return { send, fetcher };
}

describe('order KPI Edge routing', () => {
  it('routes get_order_kpi_report with the four gateway arguments and private no-store response', async () => {
    const { send, fetcher } = fixture();
    const response = await send();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ orders: [], tallyInvoices: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe('https://database.example.test/rest/v1/rpc/stockflow_order_kpi_gateway');
    expect(JSON.parse(options.body)).toEqual({ p_gateway_key: key, p_actor_email: 'operations@example.test', p_action: 'get_order_kpi_report', p_payload: {} });
    expect(options.headers).toEqual({ apikey: 'test-secret', 'content-type': 'application/json' });
  });

  it('bypasses write admission for get_order_kpi_report', async () => {
    const admission = vi.spyOn(RequestGate.prototype, 'begin');
    try {
      const { send } = fixture();
      expect((await send()).status).toBe(200);
      expect(admission).not.toHaveBeenCalled();
    } finally { admission.mockRestore(); }
  });

  it.each([
    { actorEmail: '', action: 'get_order_kpi_report', payload: {} },
    { actorEmail: 'operations@example.test', action: 'order_kpi_unknown', payload: {} },
    { actorEmail: 'operations@example.test', action: 'get_order_kpi_report', payload: [] },
    { actorEmail: 'operations@example.test', action: 'get_order_kpi_report', payload: 'invalid' },
  ])('rejects invalid requests before RPC: %j', async body => {
    const { send, fetcher } = fixture();
    expect((await send(body)).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects an unapproved gateway key before RPC', async () => {
    const { send, fetcher } = fixture();
    const response = await send(undefined, 'unapproved-gateway-key-000000000000000000');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: 'Unauthorized gateway', code: '42501' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['sales', 'billing', 'warehouse', 'unknown'])('maps the database denial for %s to 403', async actor => {
    const { send, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(Response.json({ message: 'Order KPI access required', code: '42501' }, { status: 403 }));
    const response = await send({ actorEmail: `${actor}@example.test`, action: 'get_order_kpi_report', payload: {} });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: 'Order KPI access required', code: '42501' });
  });

  it('maps database payload validation errors to 400', async () => {
    const { send, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(Response.json({ message: 'Invalid order KPI payload', code: '22023' }, { status: 400 }));
    const response = await send({ actorEmail: 'operations@example.test', action: 'get_order_kpi_report', payload: { unexpected: true } });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: 'Invalid order KPI payload', code: '22023' });
  });
});
