import { test } from 'vitest';
import assert from 'node:assert/strict';
import { report, parseOrderKpiReport, type OrderKpiInput } from '../../lib/order-kpi';

const at = (hour: number, day = 16) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const inputs = {
  pilotStart: '2026-12-16T00:00:00+05:30', asOf: at(12, 17),
  snapshotFetchedAt: at(12, 17), tallyInvoices: [],
};

test('balance splits measure original demand, including wholly unpacked lines', () => {
  for (const [quantity, originalQuantity, packed, percent] of [[6, 10, 6, 60], [0, 5, 0, 0]]) {
    const parent = order('parent', { lines: [{ tallyKey: 'kit', quantity, originalQuantity }] });
    parent.events[1].afterLines = [{ tallyKey: 'kit', fulfilledQuantity: packed }];
    const result = report({ ...inputs, orders: [parent] });
    assert.equal(result.orderFill.averageLinePercent, percent);
    assert.equal(result.orderFill.lines.numerator, 0);
    assert.equal(result.stockShortage.numerator, 1);
    assert.equal(result.orderFill.evidenceMissing, 0);
    parent.events.push(event('order_edited', 9, 'packed', 'packed', {
      beforeLines: [{ tallyKey: 'kit', quantity, originalQuantity }],
      afterLines: [{ tallyKey: 'kit', quantity: 20 }],
    }));
    parent.lines = [{ tallyKey: 'kit', quantity: 20 }];
    assert.equal(report({ ...inputs, orders: [parent] }).orderFill.averageLinePercent, percent);
  }
});

test('balances only contribute invoice verification and the supplied waiting aggregate', () => {
  const balance = order('balance', { parentOrderId: 'parent', tallyInvoiceNumber: '123', status: 'dispatched' });
  balance.events.push(event('status_changed', 8, 'ready_for_dispatch', 'dispatched'));
  const result = report({ ...inputs, orders: [balance], balancesWaiting: { count: 2, oldestDays: 9 } }, { balance: 'corrected' });
  const empty = report({ ...inputs, orders: [] });
  assert.deepEqual(report({ ...inputs, orders: [order('cancelled-balance', {
    parentOrderId: 'parent', status: 'cancelled', events: [],
  })] }), empty);
  assert.deepEqual({ ...result, balancesWaiting: empty.balancesWaiting, tallyInvoiceVerification: empty.tallyInvoiceVerification }, empty);
  assert.equal(result.tallyInvoiceVerification.denominator, 1);
  const verified = report({ ...inputs, orders: [balance], tallyInvoices: [
    { voucherNumber: 'SD/26-27/0123', party: 'Fixture Lab', lineItems: [{ itemName: 'Test kit', quantity: 1 }] },
  ] });
  assert.equal(verified.tallyInvoiceVerification.numerator, 1);
  assert.equal(verified.tallyInvoiceVerification.invoiceStates.verified, 1);
  assert.deepEqual(parseOrderKpiReport(result).balancesWaiting, { count: 2, oldestDays: 9 });
  assert.deepEqual(empty.balancesWaiting, { count: 0, oldestDays: null });
  assert.throws(() => parseOrderKpiReport({ ...result, extra: 1 }));
  assert.throws(() => parseOrderKpiReport({ ...result, balancesWaiting: { count: 2, oldestDays: 9, customerName: 'private' } }));
});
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
  assert.deepEqual(result.orderToFirstDispatch, { sample: 2, medianHours: 8, p90Hours: 9.6, overnight: 0, missingEvidence: 1,
    speedBands: [{ band: 'under_4h', orders: 0 }, { band: 'under_24h', orders: 2 }, { band: 'under_48h', orders: 0 }, { band: 'over_48h', orders: 0 }] });
  assert.equal(result.handoffs[0].medianHours, 2);
  assert.deepEqual(result.openOrderAgeing, [{ status: 'packed', orders: 1, oldestHours: null, missingAge: 1 }]);
  assert.deepEqual(result.orderRework, { numerator: 1, denominator: 2, percent: 50, unreviewed: 2 });
  assert.deepEqual(result.stockShortage, { numerator: 2, denominator: 2, percent: 100, packingEvidenceMissing: 2,
    items: [{ item: 'Test kit', orders: 2 }] });
  assert.equal(result.handoffChartEligible, false);
});

test('dispatch speed bands use exact elapsed boundaries and sum to the sample', () => {
  const bands = ['under_4h', 'under_24h', 'under_48h', 'over_48h'];
  const durations = [1, 3.9, 4, 23.9, 24, 47.9, 48, 100];
  const orders = durations.map((hours, index) => order(String(index), { status: 'dispatched', events: [{
    ...event('status_changed', 7, 'ready_for_dispatch', 'dispatched'),
    createdAt: new Date(Date.parse(at(1)) + hours * 3_600_000).toISOString(),
  }] }));
  for (const [index, item] of orders.entries()) {
    const timing = report({ ...inputs, asOf: at(12, 21), orders: [item] }).orderToFirstDispatch;
    assert.deepEqual(timing.speedBands, bands.map((band, i) => ({ band, orders: i === Math.floor(index / 2) ? 1 : 0 })));
  }
  const result = report({ ...inputs, asOf: at(12, 21), orders });
  assert.deepEqual(result.orderToFirstDispatch.speedBands, bands.map(band => ({ band, orders: 2 })));
  assert.equal(result.orderToFirstDispatch.speedBands.reduce((sum, row) => sum + row.orders, 0), result.orderToFirstDispatch.sample);
  assert.ok(result.handoffs.every(row => !('speedBands' in row)));
  assert.deepEqual(parseOrderKpiReport(result), result);
  const { speedBands, ...withoutBands } = result.orderToFirstDispatch;
  assert.throws(() => parseOrderKpiReport({ ...result, orderToFirstDispatch: withoutBands }), /Invalid order KPI response/);
  for (const invalid of [{ band: 'unknown', orders: 1 }, { band: 'under_4h', orders: Infinity }, { band: 'under_4h', orders: '1' }]) {
    assert.throws(() => parseOrderKpiReport({ ...result, orderToFirstDispatch: { ...result.orderToFirstDispatch, speedBands: [invalid] } }));
  }
  const empty = report({ ...inputs, orders: [] });
  assert.deepEqual(empty.orderToFirstDispatch.speedBands, speedBands.map(({ band }) => ({ band, orders: 0 })));
  assert.equal(empty.orderToFirstDispatch.sample, 0);
  assert.deepEqual(parseOrderKpiReport(empty), empty);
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
  const { orderFill: omitted, ...missingFill } = result;
  assert.ok(omitted);
  assert.throws(() => parseOrderKpiReport(missingFill));
  assert.throws(() => parseOrderKpiReport({ ...result, orderFill: { ...result.orderFill, averageLinePercent: Infinity } }));
});

test('fill uses equally weighted lines and excludes missing packing evidence', () => {
  const packed = order('full');
  packed.events[1].afterLines![0].fulfilledQuantity = 2;
  const full = report({ ...inputs, orders: [packed] });
  assert.deepEqual(full.orderFill, { lines: { numerator: 1, denominator: 1, percent: 100 },
    averageLinePercent: 100, orders: { numerator: 1, denominator: 1, percent: 100 }, evidenceMissing: 0 });
  const short = order('short');
  short.lines = [{ tallyKey: 'kit', quantity: 2 }, { tallyKey: 'box', quantity: 10 }, { tallyKey: 'unit', quantity: 100 }];
  short.events[1] = { ...short.events[1], linesUpdated: 3, afterLines: [
    { tallyKey: 'kit', fulfilledQuantity: 1 }, { tallyKey: 'box', fulfilledQuantity: 10 }, { tallyKey: 'unit', fulfilledQuantity: 100 },
  ] };
  const result = report({ ...inputs, orders: [short, order('missing', { events: [] })] });
  assert.deepEqual(result.orderFill, { lines: { numerator: 2, denominator: 3, percent: 66.7 },
    averageLinePercent: 83.3, orders: { numerator: 0, denominator: 1, percent: 0 }, evidenceMissing: 1 });
  // (1/2 + 10/10 + 100/100) / 3 = 83.3%, regardless of units.
  assert.deepEqual(result.stockShortage, { numerator: 1, denominator: 1, percent: 100,
    packingEvidenceMissing: 1, items: [{ item: 'kit', orders: 1 }] });
  const combined = report({ ...inputs, orders: [packed, short] });
  assert.equal(combined.orderFill.averageLinePercent, 87.5);
  assert.equal(combined.orderFill.orders.percent, 50);
  const missing = report({ ...inputs, orders: [order('missing', { events: [] })] });
  assert.equal(missing.orderFill.lines.percent, null);
  assert.equal(missing.orderFill.averageLinePercent, null);
});

test('same-day dispatch uses first dispatch and India dates', () => {
  const same = order('same', { status: 'dispatched' });
  same.events.push(event('status_changed', 7, 'ready_for_dispatch', 'dispatched'),
    { ...event('status_changed', 8, 'ready_for_dispatch', 'dispatched'), createdAt: at(8, 17) });
  const overnight = order('overnight', { status: 'dispatched' });
  overnight.events.push(event('status_changed', 20, 'ready_for_dispatch', 'dispatched'));
  const result = report({ ...inputs, orders: [same, overnight, order('missing', { status: 'dispatched', events: [] })] });
  assert.deepEqual(result.sameDayDispatch, { numerator: 1, denominator: 2, percent: 50 });
  assert.deepEqual(result.perDay, [
    { day: '2026-12-16', placed: 3, dispatched: 1 }, { day: '2026-12-17', placed: 0, dispatched: 1 },
  ]);
});

test('daily counts zero-fill, clip to pilot start, and apply the India boundary', () => {
  const boundary = order('boundary', { createdAt: at(20), events: [] });
  const result = report({ ...inputs, asOf: at(12, 18), orders: [boundary, order('cancelled', { status: 'cancelled' })] });
  assert.deepEqual(result.perDay, [
    { day: '2026-12-16', placed: 0, dispatched: 0 }, { day: '2026-12-17', placed: 1, dispatched: 0 },
    { day: '2026-12-18', placed: 0, dispatched: 0 },
  ]);
  const window = report({ ...inputs, asOf: at(12, 31), orders: [boundary] });
  assert.equal(window.perDay.length, 14);
  assert.equal(window.perDay[0].day, '2026-12-18');
  assert.equal(window.perDay.at(-1)!.day, '2026-12-31');
  assert.ok(window.perDay.every(row => row.placed === 0 && row.dispatched === 0));
  assert.deepEqual(report({ ...inputs, asOf: at(12, 15), orders: [] }).perDay, []);
});

test('corrections count once at the first correcting step including reviews and overrides', () => {
  const edited = order('edit');
  edited.events.push(event('order_edited', 7, 'packed', 'packed', {
    beforeLines: [{ tallyKey: 'kit', quantity: 2 }], afterLines: [{ tallyKey: 'kit', quantity: 3 }],
  }), event('billing_reconciliation_reviewed', 8, 'packed', 'packed', { outcome: 'tally_corrected' }));
  const reviewed = order('review');
  reviewed.events.push(event('billing_reconciliation_reviewed', 9, 'packed', 'packed', { outcome: 'tally_corrected' }));
  const unknown = order('unknown');
  unknown.events.push({ ...edited.events.at(-2)!, fromStatus: null });
  const result = report({ ...inputs, orders: [edited, reviewed, order('override'), unknown] }, { override: 'corrected', edit: 'corrected' });
  assert.deepEqual(result.reworkByStep, [
    { step: 'billing_review', orders: 2 }, { step: 'packed', orders: 1 }, { step: 'unknown', orders: 1 },
  ]);
  assert.deepEqual(result.orderRework, { numerator: 4, denominator: 4, percent: 100, unreviewed: 0 });
});

