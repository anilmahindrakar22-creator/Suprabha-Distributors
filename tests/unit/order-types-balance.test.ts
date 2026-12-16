import { describe, expect, it } from 'vitest';
import { type OrderCommand, validateOrderCommand, orderedQuantityTotal, quantitySummary, filterOrders, rootOrderNumber } from '../../lib/order-types';
import { balanceOfLabel, balanceOrderLabel, balanceWaitingDays, balanceWaitingLabel, isBalanceOrder, isBalanceWaitingForStock, isOrderBackOrdered, isSplitOrder, orderAttentionReasons, type OrderSummary } from '../../lib/order-types';
import { orderListFlag } from '../../lib/order-list-groups';

const now = new Date('2026-12-16T06:00:00Z');
const waiting = (days: number): OrderSummary => ({
  id: 'balance', orderNumber: 'SF-001-B1', parentOrderId: 'parent', parentOrderNumber: 'SF-001', balanceSeq: 1,
  customerName: 'City Lab', customerPhone: null, status: 'confirmed', source: 'phone', notes: null, version: 1,
  createdAt: new Date(now.getTime() - days * 86_400_000).toISOString(),
  updatedAt: new Date(now.getTime() - days * 86_400_000).toISOString(),
  totalQuantity: 4, reservedQuantity: 0, lineCount: 1, tallyInvoiceNumber: null,
  lines: [{ tallyKey: 'ITEM-A', itemName: 'Glucose', itemGroup: null, baseUnit: 'Nos', quantity: 4, reservedQuantity: 0, fulfilledQuantity: 0 }],
  events: [], exceptions: [], installations: [],
});

describe('linked balance orders', () => {
  it('finds the root number and filters only open balance orders as backlog', () => {
    const balance = waiting(0);
    const root = { ...balance, id: 'root', orderNumber: 'SF-001', parentOrderId: null, parentOrderNumber: null };
    expect(rootOrderNumber(balance)).toBe('SF-001');
    expect(rootOrderNumber(root)).toBe('SF-001');
    expect(rootOrderNumber({ ...root, parentOrderNumber: undefined })).toBe('SF-001');
    const packed = { ...balance, id: 'packed', status: 'packed' };
    expect(filterOrders([root, balance, packed, { ...balance, status: 'delivered' }, { ...balance, status: 'cancelled' }], '', 'backlog')).toEqual([balance, packed]);
    expect(filterOrders([root, balance], rootOrderNumber(balance), 'all')).toEqual([root, balance]);
  });
  it('shows ordered and current quantities for a trimmed parent, including zero lines', () => {
    const line = waiting(0).lines[0];
    const parent = { totalQuantity: 3, lines: [{ ...line, quantity: 3, originalQuantity: 5 }, { ...line, quantity: 0, originalQuantity: 2 }] };
    expect(orderedQuantityTotal(parent)).toBe(7);
    expect(quantitySummary(parent)).toBe('3 of 7');
    expect(quantitySummary({ lines: [{ ...line, quantity: 3, originalQuantity: 5 }] })).toBe('3 of 5');
  });

  it('keeps normal and balance quantities unchanged and uses workspace number formatting', () => {
    expect(orderedQuantityTotal(waiting(0))).toBe(4);
    expect(quantitySummary(waiting(0))).toBe('4');
    const line = { ...waiting(0).lines[0], quantity: 1234, originalQuantity: null };
    expect(quantitySummary({ totalQuantity: 1234, lines: [line] })).toBe('1,234');
  });

  it('falls back to the list total without inventing an ordered quantity', () => {
    for (const order of [{ totalQuantity: 3 }, { totalQuantity: 3, lines: [] }]) {
      expect(orderedQuantityTotal(order)).toBe(3);
      expect(quantitySummary(order)).toBe('3');
    }
    expect(orderedQuantityTotal({})).toBe(0);
    expect(quantitySummary({})).toBe('0');
  });

  it.each([0, 2])('identifies a parent trimmed to %s units as split', (quantity) => {
    const order = waiting(0);
    const untouched = { ...order.lines[0], originalQuantity: 4 };
    const trimmed = { ...order.lines[0], tallyKey: 'ITEM-B', originalQuantity: 4, quantity };
    expect(isSplitOrder({ ...order, parentOrderId: null, lines: [untouched, trimmed] })).toBe(true);
  });

  it('keeps normal and untouched balance orders editable', () => {
    const order = waiting(0);
    expect(isSplitOrder(order)).toBe(false);
    expect(isSplitOrder({ ...order, parentOrderId: null })).toBe(false);
    for (const originalQuantity of [undefined, null, 0, 3, 4]) {
      expect(isSplitOrder({ ...order, lines: [{ ...order.lines[0], originalQuantity }] })).toBe(false);
    }
    expect(isSplitOrder({ ...order, lines: [] })).toBe(false);
  });

  it('identifies balance orders and their untouched confirmed waiting state', () => {
    const order = waiting(3);
    expect(isBalanceOrder(order)).toBe(true);
    expect(isBalanceOrder({ ...order, parentOrderId: null })).toBe(false);
    expect(isBalanceOrder({ ...order, parentOrderId: undefined })).toBe(false);
    expect(isBalanceWaitingForStock(order)).toBe(true);
    expect(isBalanceWaitingForStock({ ...order, status: 'packed' })).toBe(false);
    expect(isBalanceWaitingForStock({ ...order, parentOrderId: undefined })).toBe(false);
    expect(isBalanceWaitingForStock({ ...order, lines: [{ ...order.lines[0], fulfilledQuantity: 1 }] })).toBe(false);
  });

  it('counts whole waiting days and formats the fixed wording', () => {
    expect(balanceWaitingDays(waiting(3), now)).toBe(3);
    expect(balanceWaitingDays(waiting(0.9), now)).toBe(0);
    expect(balanceWaitingDays(waiting(-1), now)).toBe(0);
    expect(balanceWaitingDays({ ...waiting(3), createdAt: 'invalid' }, now)).toBe(0);
    expect(balanceOfLabel(waiting(3))).toBe('Balance of SF-001');
    expect(balanceOfLabel({ ...waiting(3), parentOrderId: null })).toBeNull();
    expect(balanceOfLabel({ ...waiting(3), parentOrderNumber: null })).toBeNull();
    expect(balanceWaitingLabel(waiting(3), now)).toBe('Waiting for stock · 3 days');
    expect(balanceWaitingLabel(waiting(0), now)).toBe('Waiting for stock · today');
    expect(balanceOrderLabel(waiting(3))).toBe('Balance order SF-001-B1 · Waiting for stock');
    expect(balanceOrderLabel({ orderNumber: 'SF-001-B1', status: 'billed_in_tally' })).toBe('Balance order SF-001-B1 · Billed in Tally');
  });

  it.each([3, 7, 30])('exempts a waiting balance at %s days from no progress', (days) => {
    const reasons = orderAttentionReasons(waiting(days), now);
    expect(reasons.some(reason => reason.startsWith('No progress'))).toBe(false);
    expect(reasons).toEqual(days > 7 ? ['Waiting for stock over 7 days'] : []);
    expect(orderListFlag(waiting(days), now)?.label).not.toBe('Stalled');
  });

  it('retains other attention rules while waiting and normal rules after packing', () => {
    expect(orderAttentionReasons({ ...waiting(3), expectedDeliveryDate: '2026-12-15' }, now)).toEqual(['Delivery overdue']);
    const packed = { ...waiting(30), status: 'packed', lines: [{ ...waiting(30).lines[0], fulfilledQuantity: 4 }] };
    expect(orderAttentionReasons(packed, now)).toEqual(['No progress for over 24 hours']);
    expect(orderAttentionReasons({ ...waiting(3), parentOrderId: null }, now)).toEqual(['No progress for over 24 hours']);
  });

  it('does not flag a trimmed parent as back-ordered', () => {
    const parent = { ...waiting(3), parentOrderId: null, status: 'packed', lines: [{ ...waiting(3).lines[0], quantity: 6, fulfilledQuantity: 6, originalQuantity: 10 }] };
    expect(isOrderBackOrdered(parent)).toBe(false);
    expect(orderAttentionReasons(parent, now)).not.toContain('Partial fulfilment or back-order');
  });
});

type Fulfilment = Extract<OrderCommand, { action: 'save_fulfilment' }>;
const base: Fulfilment = {
  action: 'save_fulfilment',
  payload: {
    idempotencyKey: 'balance-packing-test-001',
    orderId: '10e8c009-bb98-43e9-9946-123456789abc',
    expectedVersion: 3,
    lines: [{ tallyKey: 'ITEM-A', fulfilledQuantity: 6 }, { tallyKey: 'ITEM-B', fulfilledQuantity: 0 }],
  },
};
const command = (extra: Record<string, unknown>) => ({ ...base, payload: { ...base.payload, ...extra } });

describe('short-pack command contract', () => {
  it('passes a balance action and optional reason through', () => {
    const value: Fulfilment = { ...base, payload: { ...base.payload, shortfallAction: 'balance', shortfallReason: 'Stock pending' } };
    expect(validateOrderCommand(value)).toEqual(value);
    expect(validateOrderCommand(command({ shortfallAction: 'balance' }))).not.toBeNull();
    expect(validateOrderCommand(command({ shortfallAction: 'balance', shortfallReason: '  Stock pending  ' }))).toMatchObject({ payload: { shortfallReason: 'Stock pending' } });
    expect(validateOrderCommand(command({ shortfallAction: 'balance', shortfallReason: ' ab ' }))).toBeNull();
    expect(validateOrderCommand(command({ shortfallAction: 'balance', shortfallReason: '' }))).toBeNull();
  });

  it('accepts cancel with a reason bounded after trimming', () => {
    const value: Fulfilment = { ...base, payload: { ...base.payload, shortfallAction: 'cancel', shortfallReason: '  Customer declined remainder  ' } };
    expect(validateOrderCommand(value)).toEqual({ ...value, payload: { ...value.payload, shortfallReason: 'Customer declined remainder' } });
    for (const length of [3, 300]) {
      expect(validateOrderCommand(command({ shortfallAction: 'cancel', shortfallReason: `  ${'x'.repeat(length)}  ` }))).not.toBeNull();
    }
  });

  it.each([undefined, '', '   ', ' ab ', null, 123])('rejects cancel with invalid reason %s', (shortfallReason) => {
    expect(validateOrderCommand(command({ shortfallAction: 'cancel', shortfallReason }))).toBeNull();
  });

  it.each(['unknown', '', 'Balance', null, 1, {}])('rejects unknown action %s', (shortfallAction) => {
    expect(validateOrderCommand(command({ shortfallAction }))).toBeNull();
  });

  it.each(['balance', 'cancel', undefined])('bounds the reason for action %s', (shortfallAction) => {
    expect(validateOrderCommand(command({ shortfallAction, shortfallReason: 'x'.repeat(301) }))).toBeNull();
    expect(validateOrderCommand(command({ shortfallAction, shortfallReason: false }))).toBeNull();
  });

  it('leaves fulfilment without a shortfall action unchanged', () => {
    expect(validateOrderCommand(base)).toBe(base);
  });
});
