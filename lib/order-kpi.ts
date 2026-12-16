import { tallyInvoiceReconciliation, tallyInvoiceLineReconciliation } from './order-types';
import type { OrderSummary, TallyInvoice } from './order-types';

type KpiLine = { tallyKey: string; itemName?: string; quantity?: number | string | null; originalQuantity?: number | null; fulfilledQuantity?: number | string | null };
type KpiEvent = {
  eventType: string; createdAt: string; fromStatus: string | null; toStatus: string | null;
  beforeLines?: KpiLine[] | null; afterLines?: KpiLine[] | null;
  linesUpdated?: number | string | null; outcome?: string;
};
type KpiOrder = {
  orderNumber: string; customerName: string; createdAt: string; status: string;
  archivedAt?: string | null; tallyInvoiceNumber?: string | null;
  parentOrderId?: string | null;
  lines: KpiLine[]; events: KpiEvent[];
};
export type OrderKpiInput = {
  pilotStart: string; asOf: string; snapshotFetchedAt?: string | null;
  tallyInvoices?: (Pick<TallyInvoice, 'voucherNumber' | 'party'> & Partial<TallyInvoice>)[] | null;
  orders: KpiOrder[];
  balancesWaiting?: { count: number; oldestDays: number | null };
};
type InvoiceState = ReturnType<typeof tallyInvoiceReconciliation>;
export type OrderKpiReport = ReturnType<typeof report>;

const approvedEvents = new Set(['order_pricing_approved', 'governed_order_pricing_applied']);
const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const hour = 3_600_000;
const dispatchBands = ['under_4h', 'under_24h', 'under_48h', 'over_48h'] as const;

function transition(event: KpiEvent, status: string) {
  return event.toStatus === status && event.fromStatus !== status;
}

function summary(samples: [number, number][]) {
  const ordered = samples.map(([start, end]) => (end - start) / hour).sort((a, b) => a - b);
  const percentile = (fraction: number) => {
    if (!ordered.length) return null;
    const index = (ordered.length - 1) * fraction;
    const lo = Math.floor(index);
    return +(ordered[lo] + (ordered[Math.ceil(index)] - ordered[lo]) * (index - lo)).toFixed(2);
  };
  return {
    sample: ordered.length, medianHours: percentile(0.5), p90Hours: percentile(0.9),
    overnight: samples.filter(([a, b]) => indiaDay.format(a) !== indiaDay.format(b)).length,
  };
}

function rate(numerator: number, denominator: number) {
  return { numerator, denominator, percent: denominator ? +(100 * numerator / denominator).toFixed(1) : null };
}

function quantityMap(lines: KpiLine[] | null | undefined, field: 'quantity' | 'fulfilledQuantity', original = false) {
  if (!Array.isArray(lines) || !lines.length) return null;
  const result = new Map<string, number>();
  for (const line of lines) {
    const value = original ? line.originalQuantity ?? line[field] : line[field];
    if (!line.tallyKey || result.has(line.tallyKey) || value == null ||
        !Number.isFinite(Number(value)) || Number(value) < 0) return null;
    result.set(line.tallyKey, Number(value));
  }
  return result;
}

function packingEvidence(order: KpiOrder, events: KpiEvent[], firstPack: KpiEvent | undefined) {
  if (!firstPack) return null;
  // The Pack buttons save one complete fulfilment decision just before advancing.
  const predecessor = events.slice(0, events.indexOf(firstPack)).findLast(event =>
    event.fromStatus !== event.toStatus || ['fulfilment_updated', 'order_edited'].includes(event.eventType));
  if (predecessor?.eventType !== 'fulfilment_updated' || predecessor.toStatus !== firstPack.fromStatus) return null;
  const packed = quantityMap(predecessor.afterLines, 'fulfilledQuantity');
  const subsequentEdit = events.slice(events.indexOf(predecessor) + 1).find(event => event.eventType === 'order_edited');
  // Audit snapshots only carry fields stored by the audit function. Pre-split
  // beforeLines without originalQuantity correctly fall back to quantity.
  const requested = quantityMap(subsequentEdit ? subsequentEdit.beforeLines : order.lines, 'quantity', true);
  if (!packed || !requested || packed.size !== requested.size ||
      Number(predecessor.linesUpdated) !== requested.size ||
      [...requested].some(([key, qty]) => !packed.has(key) || qty <= 0 || packed.get(key)! > qty)) return null;
  return { requested, packed };
}

function auditCorrection(events: KpiEvent[]) {
  for (const event of events) {
    if (event.eventType === 'billing_reconciliation_reviewed' && event.outcome === 'tally_corrected') return 'billing_review';
    if (event.eventType !== 'order_edited' ||
        (event.fromStatus !== null && ['phone_order_received', 'awaiting_confirmation', 'awaiting_approval'].includes(event.fromStatus))) continue;
    const before = quantityMap(event.beforeLines, 'quantity');
    const after = quantityMap(event.afterLines, 'quantity');
    if (before && after && (before.size !== after.size ||
      [...before].some(([key, quantity]) => after.get(key) !== quantity))) return event.fromStatus ?? 'unknown';
  }
  return null;
}

export function report(input: OrderKpiInput, reviews: Record<string, 'clear' | 'corrected'> = {}) {
  const now = Date.parse(input.asOf);
  const start = Date.parse(input.pilotStart);
  if (!Number.isFinite(now) || !Number.isFinite(start) || !Array.isArray(input.orders) ||
      new Set(input.orders.map(order => order.orderNumber)).size !== input.orders.length) {
    throw new Error('Invalid KPI input. Run the reviewed extraction SQL.');
  }
  const orders = input.orders.filter(order => {
    const created = Date.parse(order.createdAt);
    if (!Number.isFinite(created)) throw new Error('Order creation timestamp is invalid.');
    return created >= start && created <= now && !order.archivedAt &&
      !order.events.some(event => event.eventType === 'archived_test_order');
  });
  const stages: { name: string; samples: [number, number][]; missing: number }[] = [
    { name: 'placement-to-packing', samples: [], missing: 0 },
    { name: 'packing-to-price-approval', samples: [], missing: 0 },
    { name: 'approval-to-tally-billing', samples: [], missing: 0 },
    { name: 'billing-to-dispatch', samples: [], missing: 0 },
  ];
  const dispatch: [number, number][] = [];
  const perDay: { day: string; placed: number; dispatched: number }[] = [];
  if (now >= start) {
    const lastDay = Date.parse(indiaDay.format(now) + 'T00:00:00Z');
    const firstDay = Math.max(Date.parse(indiaDay.format(start) + 'T00:00:00Z'), lastDay - 13 * 24 * hour);
    for (let day = firstDay; day <= lastDay; day += 24 * hour) {
      perDay.push({ day: indiaDay.format(day), placed: 0, dispatched: 0 });
    }
  }
  const reworkSteps = new Map<string, number>();
  const open = new Map<string, { status: string; orders: number; oldestHours: number | null; missingAge: number }>();
  const shortages = new Map<string, { item: string; orders: number }>();
  const invoiceStates: Partial<Record<InvoiceState, number>> = {};
  let cancelled = 0, packedWithEvidence = 0, packingEvidenceMissing = 0, shortageOrders = 0;
  let reviewed = 0, corrected = 0, alternateWorkflow = 0, approvedBeforePacking = 0;
  let verifiedInvoices = 0, billedOrders = 0, verifiedWithLineDifferences = 0, awaitingInvoiceDetail = 0;
  let completeStandardOrders = 0, dispatchEvidenceMissing = 0;
  let linesFull = 0, linesTotal = 0, lineFill = 0;
  const invoiceSource = Array.isArray(input.tallyInvoices) ? input.tallyInvoices as TallyInvoice[] : undefined;
  const invoiceStamp = input.snapshotFetchedAt || 'missing-tally-timestamp';

  for (const order of orders) {
    if (!order.parentOrderId && order.status === 'cancelled') { cancelled++; continue; }
    // The extraction orders events by timestamp and immutable audit ID.
    const createdAt = Date.parse(order.createdAt);
    const events = order.events.filter(event => {
      const time = Date.parse(event.createdAt);
      return time >= createdAt && time <= now;
    });
    const firstPack = events.find(event => transition(event, 'packed'));
    const approval = events.find(event => approvedEvents.has(event.eventType));
    const billed = events.find(event => transition(event, 'billed_in_tally'));
    const sent = events.find(event => transition(event, 'dispatched'));
    const alternate = events.some(event => event.eventType === 'sent_on_challan' || event.eventType === 'challan_billed');
    const packAt = Date.parse(firstPack?.createdAt ?? '');
    const approvedAt = Date.parse(approval?.createdAt ?? '');
    const billedAt = Date.parse(billed?.createdAt ?? '');
    const sentAt = Date.parse(sent?.createdAt ?? '');
    if (!order.parentOrderId) {
      const placedDay = perDay.find(row => row.day === indiaDay.format(createdAt));
      if (placedDay) placedDay.placed++;
      const dispatchedDay = sent && perDay.find(row => row.day === indiaDay.format(sentAt));
      if (dispatchedDay) dispatchedDay.dispatched++;
      if (sent) dispatch.push([createdAt, sentAt]);
      else if (['dispatched', 'delivered'].includes(order.status)) dispatchEvidenceMissing++;

      if (alternate) alternateWorkflow++;
      const preapproved = Number.isFinite(packAt) && approvedAt <= packAt;
      if (preapproved) approvedBeforePacking++;
      const readyToBill = preapproved ? packAt : approvedAt;
      const add = (index: number, from: number, to: number) => {
        if (Number.isFinite(to)) {
          if (Number.isFinite(from) && from <= to) stages[index].samples.push([from, to]);
          else stages[index].missing++;
        }
      };
      add(0, createdAt, packAt);
      if (!preapproved) add(1, packAt, approvedAt);
      if (!alternate) {
        add(2, Number.isFinite(packAt) ? readyToBill : NaN, billedAt);
        add(3, billedAt, sentAt);
        if (packAt <= readyToBill && readyToBill <= billedAt && billedAt <= sentAt && createdAt <= packAt) completeStandardOrders++;
      }

      if (!['delivered', 'dispatched'].includes(order.status)) {
        const group = open.get(order.status) || { status: order.status, orders: 0, oldestHours: null, missingAge: 0 };
        const entered = events.findLast(event => transition(event, order.status));
        group.orders++;
        if (entered) group.oldestHours = Math.max(group.oldestHours ?? 0, (now - Date.parse(entered.createdAt)) / hour);
        else group.missingAge++;
        open.set(order.status, group);
      }

      if (firstPack || events.some(event => transition(event, 'billed_in_tally')) ||
          ['packed', 'awaiting_tally_billing', 'billed_in_tally', 'ready_for_dispatch', 'dispatched', 'delivered'].includes(order.status)) {
        const evidence = packingEvidence(order, events, firstPack);
        if (evidence === null) packingEvidenceMissing++;
        else {
          const { requested, packed } = evidence;
          const missing = [...requested].filter(([key, qty]) => packed.get(key)! < qty).map(([key]) => key);
          linesTotal += requested.size;
          for (const [key, qty] of requested) {
            if (packed.get(key)! >= qty) linesFull++;
            lineFill += Math.min(1, packed.get(key)! / qty);
          }
          packedWithEvidence++;
          if (missing.length) shortageOrders++;
          for (const key of missing) {
            const item = shortages.get(key) || { item: order.lines.find(line => line.tallyKey === key)?.itemName ?? key, orders: 0 };
            item.orders++;
            shortages.set(key, item);
          }
        }
      }

      const reviewedOutcome = Object.hasOwn(reviews, order.orderNumber) ? reviews[order.orderNumber] : undefined;
      if (reviewedOutcome !== undefined && !['clear', 'corrected'].includes(reviewedOutcome)) throw new Error('Invalid correction review outcome.');
      const step = auditCorrection(events);
      const hasCorrection = step !== null || reviewedOutcome === 'corrected';
      if (hasCorrection || reviewedOutcome === 'clear') reviewed++;
      if (hasCorrection) {
        corrected++;
        const correctionStep = step ?? 'billing_review';
        reworkSteps.set(correctionStep, (reworkSteps.get(correctionStep) ?? 0) + 1);
      }

    }
    if (billed || order.tallyInvoiceNumber || events.some(event => event.eventType === 'challan_billed') || order.status === 'billed_in_tally') {
      billedOrders++;
      const state = tallyInvoiceReconciliation(order as OrderSummary, invoiceSource, new Date(now), invoiceStamp);
      invoiceStates[state] = (invoiceStates[state] ?? 0) + 1;
      if (state === 'verified') {
        verifiedInvoices++;
        const detail = tallyInvoiceLineReconciliation(order as OrderSummary, invoiceSource, new Date(now), invoiceStamp);
        if (detail.state === 'mismatch') verifiedWithLineDifferences++;
        if (detail.state === 'awaiting_detail') awaitingInvoiceDetail++;
      }
    }
  }

  const dispatchSummary = summary(dispatch);
  const speedBands = dispatchBands.map(band => ({ band, orders: 0 }));
  for (const [placed, sent] of dispatch) {
    const elapsed = (sent - placed) / hour;
    speedBands[elapsed < 4 ? 0 : elapsed < 24 ? 1 : elapsed < 48 ? 2 : 3].orders++;
  }
  return {
    pilotStart: input.pilotStart, asOf: input.asOf, started: now >= start,
    balancesWaiting: input.balancesWaiting ?? { count: 0, oldestDays: null },
    cohort: { orders: orders.filter(order => !order.parentOrderId).length, cancelled, completeStandardOrders, alternateWorkflow, approvedBeforePacking },
    orderToFirstDispatch: { ...dispatchSummary, missingEvidence: dispatchEvidenceMissing, speedBands },
    sameDayDispatch: rate(dispatchSummary.sample - dispatchSummary.overnight, dispatchSummary.sample),
    perDay,
    reworkByStep: [...reworkSteps].map(([step, orders]) => ({ step, orders }))
      .sort((a, b) => b.orders - a.orders || a.step.localeCompare(b.step)),
    orderFill: { lines: rate(linesFull, linesTotal),
      averageLinePercent: linesTotal ? +(100 * lineFill / linesTotal).toFixed(1) : null,
      orders: rate(packedWithEvidence - shortageOrders, packedWithEvidence), evidenceMissing: packingEvidenceMissing },
    handoffs: stages.map(({ name, samples, missing }) => ({ name, ...summary(samples), missingEvidence: missing })),
    openOrderAgeing: [...open.values()].sort((a, b) => (b.oldestHours ?? -1) - (a.oldestHours ?? -1))
      .map(group => ({ ...group, oldestHours: group.oldestHours === null ? null : +group.oldestHours.toFixed(2) })),
    orderRework: { ...rate(corrected, reviewed), unreviewed: orders.filter(order => !order.parentOrderId).length - cancelled - reviewed },
    stockShortage: { ...rate(shortageOrders, packedWithEvidence), packingEvidenceMissing,
      items: [...shortages.values()].sort((a, b) => b.orders - a.orders || a.item.localeCompare(b.item)) },
    tallyInvoiceVerification: { ...rate(verifiedInvoices, billedOrders), snapshotFetchedAt: input.snapshotFetchedAt,
      invoiceStates, verifiedWithLineDifferences, awaitingInvoiceDetail },
    handoffChartEligible: completeStandardOrders >= 30,
  };
}

export const orderKpiLabels = {
  balancesWaiting: 'Balances waiting for stock',
  orderFill: 'Order fill rate',
  sameDayDispatch: 'Dispatched the same day',
  perDay: 'Orders per day',
  reworkByStep: 'Corrections by step',
  billing_review: 'Billing review',
  unknown: 'Step not recorded',
  orderToFirstDispatch: 'Placed to first dispatch',
  under_4h: 'Under 4 hours',
  under_24h: '4 to 24 hours',
  under_48h: '1 to 2 days',
  over_48h: 'Over 2 days',
  handoffs: 'Time between steps',
  openOrderAgeing: 'Time in current step',
  orderRework: 'Orders corrected',
  stockShortage: 'Orders with stock shortages',
  tallyInvoiceVerification: 'Invoices verified in Tally',
  'placement-to-packing': 'Placed to packed',
  'packing-to-price-approval': 'Packed to approved',
  'approval-to-tally-billing': 'Approved to billed in Tally',
  'billing-to-dispatch': 'Billed to dispatched',
  not_billed: 'Not billed',
  awaiting_sync: 'Waiting for Tally sync',
  verification_stale: 'Tally data needs refreshing',
  unmatched: 'Invoice not found',
  ambiguous: 'More than one invoice match',
  customer_mismatch: 'Customer differs',
  verified: 'Verified',
} as const;

type Validator = (value: unknown) => boolean;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text: Validator = value => typeof value === 'string';
const finite: Validator = value => typeof value === 'number' && Number.isFinite(value);
const nullable = (validate: Validator): Validator => value => value === null || validate(value);
const shape = (fields: Record<string, Validator>, optional: string[] = []): Validator => value =>
  object(value) && Object.keys(value).every(key => Object.hasOwn(fields, key)) &&
  Object.entries(fields).every(([key, validate]) =>
    optional.includes(key) && value[key] === undefined || Object.hasOwn(value, key) && validate(value[key]));
const array = (validate: Validator): Validator => value => Array.isArray(value) && value.every(validate);
const summaryFields = { sample: finite, medianHours: nullable(finite), p90Hours: nullable(finite), overnight: finite, missingEvidence: finite };
const rateFields = { numerator: finite, denominator: finite, percent: nullable(finite) };
const stageNames = ['placement-to-packing', 'packing-to-price-approval', 'approval-to-tally-billing', 'billing-to-dispatch'];
const invoiceNames = ['not_billed', 'awaiting_sync', 'verification_stale', 'unmatched', 'ambiguous', 'customer_mismatch', 'verified'];
const validReport = shape({
  balancesWaiting: shape({ count: finite, oldestDays: nullable(finite) }),
  pilotStart: text, asOf: text, started: value => typeof value === 'boolean',
  cohort: shape({ orders: finite, cancelled: finite, completeStandardOrders: finite,
    alternateWorkflow: finite, approvedBeforePacking: finite }),
  orderToFirstDispatch: shape({ ...summaryFields, speedBands: array(shape({
    band: value => typeof value === 'string' && dispatchBands.some(band => band === value), orders: finite,
  })) }),
  sameDayDispatch: shape(rateFields),
  perDay: array(shape({ day: text, placed: finite, dispatched: finite })),
  reworkByStep: array(shape({ step: text, orders: finite })),
  orderFill: shape({ lines: shape(rateFields), averageLinePercent: nullable(finite), orders: shape(rateFields), evidenceMissing: finite }),
  handoffs: array(shape({ name: value => typeof value === 'string' && stageNames.includes(value), ...summaryFields })),
  openOrderAgeing: array(shape({ status: text, orders: finite, oldestHours: nullable(finite), missingAge: finite })),
  orderRework: shape({ ...rateFields, unreviewed: finite }),
  stockShortage: shape({ ...rateFields, packingEvidenceMissing: finite, items: array(shape({ item: text, orders: finite })) }),
  tallyInvoiceVerification: shape({
    ...rateFields, snapshotFetchedAt: nullable(text),
    invoiceStates: value => object(value) && Object.entries(value).every(([key, count]) => invoiceNames.includes(key) && finite(count)),
    verifiedWithLineDifferences: finite, awaitingInvoiceDetail: finite,
  }, ['snapshotFetchedAt']),
  handoffChartEligible: value => typeof value === 'boolean',
});
const privateKeys = new Set(['customerName', 'orderNumber', 'tallyInvoiceNumber', 'amount']);
function aggregatesOnly(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value !== 'object') return true;
  if (seen.has(value)) return false;
  seen.add(value);
  const valid = Reflect.ownKeys(value).every(key =>
    typeof key === 'string' && !privateKeys.has(key) &&
    aggregatesOnly((value as Record<string, unknown>)[key], seen));
  seen.delete(value);
  return valid;
}

export function parseOrderKpiReport(value: unknown): OrderKpiReport {
  if (!aggregatesOnly(value) || !validReport(value)) throw new Error('Invalid order KPI response');
  return value as OrderKpiReport;
}

