import { getChatGPTUser } from '@/app/chatgpt-auth';
import { callOrderGateway as rawOrderGateway, OrderGatewayError } from '@/lib/order-gateway';
import type { CatalogItem, CustomerDirectoryEntry, DeliveryException, EquipmentInstallation, OrderBootstrap, OrderEvent } from '@/lib/order-types';
import { isOrderDeliveryOverdue, orderNeedsBillingAttention, ordersCsv, validateOrderCommand } from '@/lib/order-types';
import { measuredJsonResponse } from '@/lib/measured-json-response';
import { matchingOrderList, parseOrderListQuery, queryBillingAttentionList, queryOrderList } from '@/lib/order-list-query';
import { BoundedJsonRequestError, readBoundedJsonRequest } from '@/lib/bounded-json-request';
import type { TallyRecentProducts } from '@/lib/tally-recent-products';

const callOrderGateway = rawOrderGateway;
const privateHeaders = { 'cache-control': 'private, no-store' };

// Keep the new server filter within the same pagination/date validation as other lists.
function parseListQuery(parameters: URLSearchParams) {
  if (parameters.get('status') !== 'challan_unbilled') return parseOrderListQuery(parameters);
  const base = new URLSearchParams(parameters);
  base.set('status', 'open');
  const query = parseOrderListQuery(base);
  return query ? { ...query, status: 'challan_unbilled' } : null;
}

function failure(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: privateHeaders });
}

async function authorizedUser() {
  const user = await getChatGPTUser();
  if (!user) throw new OrderGatewayError('Sign in required', 401);
  return user;
}

async function billingAttentionOrders(callOrderGateway: typeof rawOrderGateway, userEmail: string, query: string, captureDate: string, captureDateTo = '') {
  const payload = { page: 1, pageSize: 200, query, status: 'billing_candidates', date: captureDate, dateTo: captureDateTo };
  const first = await callOrderGateway<OrderBootstrap>(userEmail, 'list_orders', payload);
  const pages = [first];
  for (let page = 2; page <= (first.pagination?.pageCount || 1); page += 1) {
    pages.push(await callOrderGateway<OrderBootstrap>(userEmail, 'list_orders', { ...payload, page }));
  }
  const orders = pages.flatMap((page) => page.orders);
  const invoices = [...new Map(pages.flatMap((page) => page.snapshot.tallyInvoices || []).map((invoice) => [
    `${invoice.masterId || ''}|${invoice.voucherNumber}|${invoice.party}|${invoice.date}`,
    invoice,
  ])).values()];
  return {
    template: first,
    invoices,
    orders,
  };
}

type Timing = { auth?: number; gateway?: number };

function timedGateway(timing: Timing): typeof rawOrderGateway {
  return (async (...args: Parameters<typeof rawOrderGateway>) => {
    const at = performance.now();
    try {
      return await rawOrderGateway(...args);
    } finally {
      timing.gateway = (timing.gateway || 0) + (performance.now() - at);
    }
  }) as typeof rawOrderGateway;
}

function withTiming(response: Response, timing: Timing, startedAt: number): Response {
  const parts: string[] = [];
  if (timing.auth !== undefined) parts.push(`auth;dur=${Math.round(timing.auth)}`);
  if (timing.gateway !== undefined) parts.push(`gateway;dur=${Math.round(timing.gateway)}`);
  parts.push(`total;dur=${Math.round(performance.now() - startedAt)}`);
  const existing = response.headers.get('server-timing');
  response.headers.set('server-timing', existing ? `${existing}, ${parts.join(', ')}` : parts.join(', '));
  return response;
}

async function handleGet(request: Request, timing: Timing) {
  const startedAt = performance.now();
  const callOrderGateway = timedGateway(timing);
  try {
    const user = await authorizedUser();
    // Sign-in check time: about 1 ms when the verified-session cache hits.
    const authMs = performance.now() - startedAt;
    timing.auth = authMs;
    const parameters = new URL(request.url).searchParams;
    const recentProductsFor = parameters.get('recentProductsFor');
    if (recentProductsFor !== null) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recentProductsFor)) return failure('Valid customer ID is required', 400);
      return measuredJsonResponse(
        await callOrderGateway<TallyRecentProducts>(user.email, 'get_tally_recent_products', { customerId: recentProductsFor }),
        startedAt,
      );
    }
    const eventsFor = parameters.get('eventsFor');
    if (eventsFor) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventsFor)) return failure('Valid order ID is required', 400);
      return measuredJsonResponse(
        await callOrderGateway<{ events: OrderEvent[] }>(user.email, 'get_order_events', { orderId: eventsFor }),
        startedAt,
      );
    }
    const detailsFor = parameters.get('detailsFor');
    if (detailsFor) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(detailsFor)) return failure('Valid order ID is required', 400);
      return measuredJsonResponse(
        await callOrderGateway<{ exceptions: DeliveryException[]; installations: EquipmentInstallation[] }>(user.email, 'get_order_details', { orderId: detailsFor }),
        startedAt,
      );
    }
    if (parameters.get('catalog') === '1') {
      return measuredJsonResponse(
        await callOrderGateway<{ catalogVersion: string; catalog: CatalogItem[] }>(user.email, 'get_catalog'),
        startedAt,
      );
    }
    if (parameters.get('customers') === '1') {
      return measuredJsonResponse(
        await callOrderGateway<{ customerVersion: string; customers: CustomerDirectoryEntry[] }>(user.email, 'get_customers'),
        startedAt,
      );
    }
    if (parameters.get('summary') === '1') {
      return measuredJsonResponse(
        await callOrderGateway<{ operations: Record<string, number>; operationsDate: string; sourceUpdatedAt?: string | null; economicsStatus?: { state: string; pendingSince: string | null } | null }>(user.email, 'get_order_summary'),
        startedAt,
      );
    }
    if (parameters.get('list') === '1' || parameters.get('export') === '1') {
      const listQuery = parseListQuery(parameters);
      if (!listQuery) return failure('Invalid order list filters', 400);
      const exporting = parameters.get('export') === '1';
      const pageSize = exporting ? 200 : 20;
      try {
        if (listQuery.status === 'billing_attention') {
          const attention = await billingAttentionOrders(callOrderGateway, user.email, listQuery.query, listQuery.captureDate, listQuery.captureDateTo);
          if (exporting) {
            const matching = attention.orders.filter((order) => orderNeedsBillingAttention(order, attention.invoices, new Date(), attention.template.snapshot.fetchedAt));
            return new Response(`\uFEFF${ordersCsv(matching, { invoices: attention.invoices, fetchedAt: attention.template.snapshot.fetchedAt })}`, {
              headers: { ...privateHeaders, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="stockflow-billing-attention-${new Date().toISOString().slice(0, 10)}.csv"` },
            });
          }
          const page = queryBillingAttentionList(attention.orders, attention.invoices, attention.template.snapshot.fetchedAt, listQuery.page);
          return measuredJsonResponse({
            ...attention.template,
            snapshot: { ...attention.template.snapshot, tallyInvoices: attention.invoices },
            orders: page.orders,
            pagination: page.pagination,
          }, startedAt);
        }
        const first = await callOrderGateway<OrderBootstrap>(user.email, 'list_orders', {
          page: exporting ? 1 : listQuery.page,
          pageSize, query: listQuery.query, status: listQuery.status,
          date: listQuery.captureDate, dateTo: listQuery.captureDateTo || '',
        });
        if (!exporting) return measuredJsonResponse(first, startedAt, performance.now(), { auth: authMs });
        const orders = [...first.orders];
        const pageCount = first.pagination?.pageCount || 1;
        for (let page = 2; page <= pageCount; page += 1) {
          const next = await callOrderGateway<OrderBootstrap>(user.email, 'list_orders', {
            page, pageSize, query: listQuery.query, status: listQuery.status,
            date: listQuery.captureDate, dateTo: listQuery.captureDateTo || '',
          });
          orders.push(...next.orders);
        }
        return new Response(`\uFEFF${ordersCsv(orders, { invoices: first.snapshot.tallyInvoices, fetchedAt: first.snapshot.fetchedAt })}`, {
          headers: { ...privateHeaders, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="stockflow-orders-${new Date().toISOString().slice(0, 10)}.csv"` },
        });
      } catch (error) {
        if (listQuery.captureDateTo || listQuery.query.toLocaleLowerCase('en-IN').startsWith('customer:') || ['challan_unbilled', 'billing_attention', 'delivery_due_today', 'delivery_due_soon', 'back_ordered', 'backlog', 'delivery_exception', 'priority_high', 'priority_urgent'].includes(listQuery.status)) throw error;
        if (!(error instanceof OrderGatewayError) || ![400, 502].includes(error.status)) throw error;
        // Compatibility path while the database migration and edge function roll out.
      }
    }
    const result = await callOrderGateway<OrderBootstrap>(user.email, 'bootstrap');
    const delayedFailedDeliveries = result.orders.filter((order) =>
      isOrderDeliveryOverdue(order) ||
      (order.exceptions || []).some((item) => item.status === 'open' && ['delayed', 'failed_delivery'].includes(item.category)),
    ).length;
    const enriched = { ...result, operations: { ...result.operations, delayedFailedDeliveries } };
    if (parameters.get('list') === '1' || parameters.get('export') === '1') {
      const listQuery = parseListQuery(parameters);
      if (!listQuery) return failure('Invalid order list filters', 400);
      if (parameters.get('export') === '1') {
        return new Response(`\uFEFF${ordersCsv(matchingOrderList(result.orders, listQuery), { invoices: result.snapshot.tallyInvoices, fetchedAt: result.snapshot.fetchedAt })}`, {
          headers: { ...privateHeaders, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="stockflow-orders-${new Date().toISOString().slice(0, 10)}.csv"` },
        });
      }
      return measuredJsonResponse({ ...enriched, ...queryOrderList(result.orders, listQuery) }, startedAt);
    }
    return measuredJsonResponse(enriched, startedAt);
  } catch (error) {
    if (error instanceof OrderGatewayError) {
      return failure(error.message, error.status);
    }
    return failure('Order service is temporarily unavailable', 502);
  }
}

export async function GET(request: Request) {
  const t0 = performance.now();
  const timing: Timing = {};
  return withTiming(await handleGet(request, timing), timing, t0);
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const user = await authorizedUser();
    const expectedActor = request.headers.get('x-stockflow-actor');
    if (expectedActor !== null && expectedActor !== user.email) return failure('Sign in with the account that saved this order.', 403);
    const command = validateOrderCommand(await readBoundedJsonRequest(request));
    if (!command) return failure('Invalid order request', 400);

    const result = await callOrderGateway<Record<string, unknown>>(
      user.email,
      command.action,
      command.payload,
    );
    return measuredJsonResponse(result, startedAt);
  } catch (error) {
    if (error instanceof BoundedJsonRequestError) return failure(error.message, error.status);
    if (error instanceof OrderGatewayError) {
      return failure(error.message, error.status);
    }
    return failure('Order service is temporarily unavailable', 502);
  }
}
