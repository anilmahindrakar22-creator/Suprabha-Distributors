import { describe, expect, it } from 'vitest';
import { orderListPageSize, orderListUrl, parseOrderListQuery, queryBillingAttentionList, queryOrderList } from '../../lib/order-list-query';
import type { OrderSummary } from '../../lib/order-types';

function order(index: number, overrides: Partial<OrderSummary> = {}): OrderSummary {
  return {
    id: String(index), orderNumber: `SF-${index}`, customerName: `Customer ${index}`,
    customerPhone: null, status: 'phone_order_received', source: 'phone', notes: null,
    version: 1, createdAt: `2026-09-07T${String(index % 24).padStart(2, '0')}:00:00+05:30`,
    updatedAt: '2026-09-07T12:00:00+05:30', lineCount: 1, totalQuantity: 1,
    reservedQuantity: 0, tallyInvoiceNumber: null, lines: [{ tallyKey: `I-${index}`, itemName: `Item ${index}`, itemGroup: null, baseUnit: 'Nos', quantity: 1, reservedQuantity: 0 }],
    events: [], exceptions: [], installations: [], ...overrides,
  };
}

describe('bounded order list query', () => {
  it('accepts known filters and rejects abusive or malformed inputs', () => {
    expect(parseOrderListQuery(new URLSearchParams('page=2&status=history&query=lab&date=2026-09-07'))).toEqual({ page: 2, status: 'history', query: 'lab', captureDate: '2026-09-07', captureDateTo: '' });
    expect(parseOrderListQuery(new URLSearchParams('page=0'))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams('status=unknown'))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams(`query=${'x'.repeat(221)}`))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams('date=07-09-2026'))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams('date=2026-02-31'))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams('date=2026-09-07&dateTo=2026-09-06'))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams('dateTo=2026-09-07'))).toBeNull();
    expect(parseOrderListQuery(new URLSearchParams('status=awaiting_approval'))?.status).toBe('awaiting_approval');
    expect(parseOrderListQuery(new URLSearchParams('status=billing_attention'))?.status).toBe('billing_attention');
    expect(parseOrderListQuery(new URLSearchParams('status=delivery_due_today'))?.status).toBe('delivery_due_today');
    expect(parseOrderListQuery(new URLSearchParams('status=delivery_attention'))?.status).toBe('delivery_attention');
    expect(parseOrderListQuery(new URLSearchParams('status=delivery_due_soon'))?.status).toBe('delivery_due_soon');
    expect(parseOrderListQuery(new URLSearchParams('status=back_ordered'))?.status).toBe('back_ordered');
    expect(parseOrderListQuery(new URLSearchParams('status=backlog'))?.status).toBe('backlog');
    expect(parseOrderListQuery(new URLSearchParams('status=delivery_exception'))?.status).toBe('delivery_exception');
    expect(parseOrderListQuery(new URLSearchParams('status=priority_urgent'))?.status).toBe('priority_urgent');
  });

  it('returns only one page while retaining the full matching count', () => {
    const orders = Array.from({ length: 45 }, (_, index) => order(index + 1));
    const result = queryOrderList(orders, { page: 2, query: '', status: 'open', captureDate: '' });
    expect(result.orders).toHaveLength(orderListPageSize);
    expect(result.orders[0]?.orderNumber).toBe('SF-21');
    expect(result.pagination).toEqual({ page: 2, pageCount: 3, pageSize: 20, total: 45 });
  });

  it('searches product and invoice fields before pagination', () => {
    const orders = [order(1), order(2, { tallyInvoiceNumber: 'SD/26-27/0552' }), order(3, { lines: [{ tallyKey: 'P', itemName: 'Penicillin Kit', itemGroup: null, baseUnit: 'Nos', quantity: 1, reservedQuantity: 0 }] })];
    expect(queryOrderList(orders, { page: 1, query: '0552', status: 'all', captureDate: '' }).pagination.total).toBe(1);
    expect(queryOrderList(orders, { page: 1, query: 'penicillin', status: 'all', captureDate: '' }).orders[0]?.orderNumber).toBe('SF-3');
  });

  it('builds encoded list and full-export URLs from the same filters', () => {
    const query = { page: 3, query: 'A&B Lab', status: 'history', captureDate: '2026-09-07' };
    expect(orderListUrl(query)).toBe('/api/orders?list=1&page=3&status=history&query=A%26B+Lab&date=2026-09-07');
    expect(orderListUrl(query, true)).toBe('/api/orders?export=1&page=3&status=history&query=A%26B+Lab&date=2026-09-07');
    expect(orderListUrl({ ...query, captureDateTo: '2026-09-09' })).toBe('/api/orders?list=1&page=3&status=history&query=A%26B+Lab&date=2026-09-07&dateTo=2026-09-09');
  });

  it('filters an inclusive order date range before pagination', () => {
    const orders = [order(1, { createdAt: '2026-09-02T18:29:59Z' }), order(2, { createdAt: '2026-09-02T18:30:00Z' }), order(3, { createdAt: '2026-09-04T18:29:59Z' }), order(4, { createdAt: '2026-09-04T18:30:00Z' })];
    const result = queryOrderList(orders, { page: 1, query: '', status: 'all', captureDate: '2026-09-03', captureDateTo: '2026-09-04' });
    expect(result.orders.map((item) => item.id)).toEqual(['2', '3']);
  });

  it('paginates billing discrepancies after reconciling the complete candidate set', () => {
    const billed = Array.from({ length: 22 }, (_, index) => order(index + 1, { status: 'billed_in_tally', tallyInvoiceNumber: String(500 + index) }));
    const result = queryBillingAttentionList(billed, [], '2026-09-07T11:55:00+05:30', 2, new Date('2026-09-07T12:00:00+05:30'));
    expect(result.orders).toHaveLength(2);
    expect(result.pagination).toEqual({ page: 2, pageCount: 2, pageSize: 20, total: 22 });
  });

  it('excludes invoices matching packed quantities and retains invoices exceeding them', () => {
    const billed = [1, 2].map((index) => order(index, {
      status: 'billed_in_tally', tallyInvoiceNumber: `INV-${index}`, totalQuantity: 3,
      lines: [{ ...order(index).lines[0], quantity: 3, fulfilledQuantity: 2 }],
    }));
    const invoices = billed.map((item, index) => ({
      voucherNumber: item.tallyInvoiceNumber!, reference: null, party: item.customerName,
      date: '20260907', masterId: item.id, lineItems: [{ itemName: item.lines[0].itemName, quantity: index === 0 ? 2 : 3 }],
    }));
    const result = queryBillingAttentionList(billed, invoices, '2026-09-07T11:55:00+05:30', 1, new Date('2026-09-07T12:00:00+05:30'));
    expect(result.orders).toEqual([billed[1]]);
    expect(result.pagination).toEqual({ page: 1, pageCount: 1, pageSize: 20, total: 1 });
  });
});
