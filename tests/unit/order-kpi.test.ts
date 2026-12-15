import { test } from 'vitest';
import assert from 'node:assert/strict';
import { report, parseOrderKpiReport, type OrderKpiInput } from '../../lib/order-kpi';

const at = (hour: number, day = 16) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const inputs = {
  pilotStart: '2026-12-16T00:00:00+05:30', asOf: at(12, 17),
  snapshotFetchedAt: at(12, 17), tallyInvoices: [],
};
function event(eventType: string, hour: number, fromStatus: string | null, toStatus: string | null, extra: Partial<OrderKpiInput['orders'][number]['events'][number]> = {}) {
  return { eventType, createdAt: at(hour), fromStatus, toStatus, ...extra };
}
function order(orderNumber: string, overrides: Partial<OrderKpiInput['orders'][number]> = {}): OrderKpiInput['orders'][number] {
  return {
    orderNumber, customerName: 'Fixture Lab', createdAt: at(1),
    status: 'ready_for_dispatch', lines: [{ tallyKey: 'kit', itemName: 'Test kit', quantity: 2, fulfilledQuantity: 1 }],
    events: [
      event('order_created', 1, null, 'picked'),
      event('fulfilment_updated', 2, 'picked', 'picked', { linesUpdated: 1, afterLines: [{ tallyKey: 'kit', fulfilledQuantity: 1 }] }),
      event('status_changed', 3, 'picked', 'packed'),
      event('order_pricing_approved', 4, 'packed', 'packed'),
      event('status_changed', 5, 'awaiting_tally_billing', 'billed_in_tally'),
      event('status_changed', 6, 'billed_in_tally', 'ready_for_dispatch'),
    ],
    ...overrides,
  };
}

test('normal and split orders, cancellations, archived orders, old orders and missing records', () => {
  const first = order('1');
  first.status = 'delivered';
  first.events.push(
    event('status_changed', 7, 'ready_for_dispatch', 'dispatched'),
    event('status_changed', 8, 'ready_for_dispatch', 'dispatched'),
    event('billing_reconciliation_reviewed', 9, 'delivered', 'delivered', { outcome: 'tally_corrected' }),
    event('billing_reconciliation_reviewed', 10, 'delivered', 'delivered', { outcome: 'tally_corrected' }),
  );
  const second = order('2');
  second.status = 'dispatched';
  second.events.push(event('status_changed', 11, 'ready_for_dispatch', 'dispatched'));
  const result = report({ ...inputs, orders: [
    first, second, order('3', { status: 'cancelled' }), order('4', { archivedAt: at(9) }),
    order('5', { createdAt: at(1, 15) }), order('6', { status: 'dispatched', events: [] }),
    order('7', { status: 'packed', events: [] }),
  ] }, { 2: 'clear' });
  assert.deepEqual(result.cohort, {
    orders: 5, cancelled: 1, completeStandardOrders: 2, alternateWorkflow: 0, approvedBeforePacking: 0,
  });
  assert.deepEqual(result.orderToFirstDispatch, { sample: 2, medianHours: 8, p90Hours: 9.6, overnight: 0, missingEvidence: 1 });
  assert.equal(result.handoffs[0].medianHours, 2);
  assert.deepEqual(result.openOrderAgeing, [{ status: 'packed', orders: 1, oldestHours: null, missingAge: 1 }]);
  assert.deepEqual(result.orderRework, { numerator: 1, denominator: 2, percent: 50, unreviewed: 2 });
  assert.deepEqual(result.stockShortage, { numerator: 2, denominator: 2, percent: 100, packingEvidenceMissing: 2,
    items: [{ item: 'Test kit', orders: 2 }] });
  assert.equal(result.handoffChartEligible, false);
});

test('automatic approvals, packing snapshot before an edit, and challan workflow', () => {
  const first = order('1');
  first.events.splice(1, 0, event('governed_order_pricing_applied', 1, 'picked', 'picked'));
  first.events.splice(4, 0, event('order_edited', 3, 'packed', 'packed', {
    beforeLines: [{ tallyKey: 'kit', quantity: 1 }], afterLines: [{ tallyKey: 'kit', quantity: 2 }],
  }));
  const challan = order('2', {
    status: 'dispatched',
    events: [...order('2').events.slice(0, 4), event('sent_on_challan', 5, 'packed', 'ready_for_dispatch'),
      event('status_changed', 6, 'ready_for_dispatch', 'dispatched'), event('challan_billed', 8, 'dispatched', 'dispatched')],
  });
  const result = report({ ...inputs, orders: [first, challan] });
  assert.equal(result.cohort.approvedBeforePacking, 1);
  assert.equal(result.cohort.alternateWorkflow, 1);
  assert.equal(result.handoffs[1].sample, 1);
  assert.equal(result.handoffs[2].medianHours, 2);
  assert.equal(result.handoffs[3].sample, 0);
  assert.equal(result.stockShortage.numerator, 1);
  assert.equal(result.stockShortage.denominator, 2);
  assert.equal(result.orderRework.numerator, 1);
  assert.equal(result.openOrderAgeing[0].oldestHours, 30);
});

test('canonical Tally identity, pending/stale data and line differences stay distinct', () => {
  const billed = order('1', { tallyInvoiceNumber: '0012' });
  const missing = order('2', { tallyInvoiceNumber: '0013' });
  const invoice = { voucherNumber: 'SD/26-27/0012', party: 'Fixture Lab', lineItems: [{ itemName: 'Test kit', quantity: 2 }] };
  const verified = report({ ...inputs, orders: [billed, missing], tallyInvoices: [invoice] });
  assert.deepEqual(verified.tallyInvoiceVerification.invoiceStates, { verified: 1, unmatched: 1 });
  assert.equal(verified.tallyInvoiceVerification.verifiedWithLineDifferences, 1);
  assert.equal(verified.tallyInvoiceVerification.percent, 50);
  assert.deepEqual(report({ ...inputs, orders: [billed], tallyInvoices: [invoice], snapshotFetchedAt: at(4) })
    .tallyInvoiceVerification.invoiceStates, { verification_stale: 1 });
  assert.deepEqual(report({ ...inputs, orders: [billed], tallyInvoices: null })
    .tallyInvoiceVerification.invoiceStates, { awaiting_sync: 1 });
  assert.doesNotMatch(JSON.stringify(verified), /Fixture Lab|0012/);
});

test('customer mismatch is counted and parses; parser accepts only reconciliation states', () => {
  const billed = order('1', { tallyInvoiceNumber: '0012' });
  const mismatch = report({ ...inputs, orders: [billed], tallyInvoices: [
    { voucherNumber: 'SD/26-27/0012', party: 'Another customer', lineItems: [{ itemName: 'Test kit', quantity: 2 }] },
  ], snapshotFetchedAt: inputs.snapshotFetchedAt });
  assert.equal(mismatch.tallyInvoiceVerification.invoiceStates.customer_mismatch, 1);
  assert.deepEqual(parseOrderKpiReport(mismatch), mismatch);

  const states = ['not_billed', 'awaiting_sync', 'verification_stale', 'unmatched', 'ambiguous', 'customer_mismatch', 'verified'];
  const result = report({ ...inputs, orders: [] });
  assert.doesNotThrow(() => parseOrderKpiReport({ ...result,
    tallyInvoiceVerification: { ...result.tallyInvoiceVerification, invoiceStates: Object.fromEntries(states.map(state => [state, 1])) },
  }));
  assert.throws(() => parseOrderKpiReport({ ...result,
    tallyInvoiceVerification: { ...result.tallyInvoiceVerification, invoiceStates: { outside_state: 1 } },
  }));
});

test('unstarted pilot and minimum of 30 complete standard orders', () => {
  const empty = report({ ...inputs, asOf: at(3, 15), orders: [order('1')] });
  assert.equal(empty.started, false);
  assert.equal(empty.orderToFirstDispatch.medianHours, null);
  assert.equal(empty.stockShortage.percent, null);
  const orders = Array.from({ length: 30 }, (_, index) => {
    const item = order(String(index + 1), { status: 'dispatched' });
    item.events.push(event('status_changed', 7, 'ready_for_dispatch', 'dispatched'));
    return item;
  });
  assert.equal(report({ ...inputs, orders: orders.slice(0, 29) }).handoffChartEligible, false);
  assert.equal(report({ ...inputs, orders }).handoffChartEligible, true);
});
test('strict aggregate parser accepts the calculation and its JSON form', () => {
  const result = report({ ...inputs, orders: [order('1')] });
  assert.deepEqual(parseOrderKpiReport(result), result);
  assert.deepEqual(parseOrderKpiReport(JSON.parse(JSON.stringify(result))), result);
});
test('strict aggregate parser rejects private keys, unknown fields and invalid values', () => {
  const result = report({ ...inputs, orders: [order('1')] });
  for (const key of ['customerName', 'orderNumber', 'tallyInvoiceNumber', 'amount', 'unknown']) {
    assert.throws(() => parseOrderKpiReport({ ...result, [key]: 'private' }));
    assert.throws(() => parseOrderKpiReport({ ...result, cohort: { ...result.cohort, [key]: 'private' } }));
  }
  assert.throws(() => parseOrderKpiReport({ ...result, cohort: { ...result.cohort, orders: NaN } }));
  assert.throws(() => parseOrderKpiReport({ ...result, cohort: { ...result.cohort, orders: Infinity } }));
  assert.throws(() => parseOrderKpiReport({ ...result, started: 'true' }));
});

