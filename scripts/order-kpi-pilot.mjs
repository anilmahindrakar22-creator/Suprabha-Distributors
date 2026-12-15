import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

// Resolve the app's extensionless import for Node's standalone TypeScript support.
const orderTypes = new URL('../lib/order-types.ts', import.meta.url).href;
const loader = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(context.parentURL === orderTypes && specifier === './user-types'
      ? './user-types.ts' : specifier, context);
  },
});
const { tallyInvoiceReconciliation, tallyInvoiceLineReconciliation } = await import(orderTypes);
loader.deregister();

const approvedEvents = new Set(['order_pricing_approved', 'governed_order_pricing_applied']);
const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const hour = 3_600_000;

function transition(event, status) {
  return event.toStatus === status && event.fromStatus !== status;
}

function summary(samples) {
  const ordered = samples.map(([start, end]) => (end - start) / hour).sort((a, b) => a - b);
  const percentile = fraction => {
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

function rate(numerator, denominator) {
  return { numerator, denominator, percent: denominator ? +(100 * numerator / denominator).toFixed(1) : null };
}

function quantityMap(lines, field) {
  if (!Array.isArray(lines) || !lines.length) return null;
  const result = new Map();
  for (const line of lines) {
    if (!line.tallyKey || result.has(line.tallyKey) || line[field] == null ||
        !Number.isFinite(Number(line[field])) || Number(line[field]) < 0) return null;
    result.set(line.tallyKey, Number(line[field]));
  }
  return result;
}

function shortageItems(order, events, firstPack) {
  if (!firstPack) return null;
  // The Pack buttons save one complete fulfilment decision just before advancing.
  const predecessor = events.slice(0, events.indexOf(firstPack)).findLast(event =>
    event.fromStatus !== event.toStatus || ['fulfilment_updated', 'order_edited'].includes(event.eventType));
  if (predecessor?.eventType !== 'fulfilment_updated' || predecessor.toStatus !== firstPack.fromStatus) return null;
  const packed = quantityMap(predecessor.afterLines, 'fulfilledQuantity');
  const subsequentEdit = events.slice(events.indexOf(predecessor) + 1).find(event => event.eventType === 'order_edited');
  const requested = quantityMap(subsequentEdit ? subsequentEdit.beforeLines : order.lines, 'quantity');
  if (!packed || !requested || packed.size !== requested.size ||
      Number(predecessor.linesUpdated) !== requested.size ||
      [...requested].some(([key, qty]) => !packed.has(key) || qty <= 0 || packed.get(key) > qty)) return null;
  return [...requested].filter(([key, qty]) => packed.get(key) < qty).map(([key]) => key);
}

function auditCorrection(events) {
  return events.some(event => {
    if (event.eventType === 'billing_reconciliation_reviewed') return event.outcome === 'tally_corrected';
    if (event.eventType !== 'order_edited' ||
        ['phone_order_received', 'awaiting_confirmation', 'awaiting_approval'].includes(event.fromStatus)) return false;
    const before = quantityMap(event.beforeLines, 'quantity');
    const after = quantityMap(event.afterLines, 'quantity');
    return before && after && (before.size !== after.size ||
      [...before].some(([key, quantity]) => after.get(key) !== quantity));
  });
}

export function report(input, reviews = {}) {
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
  const stages = [
    { name: 'placement-to-packing', samples: [], missing: 0 },
    { name: 'packing-to-price-approval', samples: [], missing: 0 },
    { name: 'approval-to-tally-billing', samples: [], missing: 0 },
    { name: 'billing-to-dispatch', samples: [], missing: 0 },
  ];
  const dispatch = [];
  const open = new Map();
  const shortages = new Map();
  const invoiceStates = {};
  let cancelled = 0, packedWithEvidence = 0, packingEvidenceMissing = 0, shortageOrders = 0;
  let reviewed = 0, corrected = 0, alternateWorkflow = 0, alreadyPricedAtPacking = 0;
  let verifiedInvoices = 0, billedOrders = 0, verifiedWithLineDifferences = 0, awaitingInvoiceDetail = 0;
  let completeStandardOrders = 0, dispatchEvidenceMissing = 0;
  const invoiceSource = Array.isArray(input.tallyInvoices) ? input.tallyInvoices : undefined;
  const invoiceStamp = input.snapshotFetchedAt || 'missing-tally-timestamp';

  for (const order of orders) {
    if (order.status === 'cancelled') { cancelled++; continue; }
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
    const packAt = Date.parse(firstPack?.createdAt);
    const approvedAt = Date.parse(approval?.createdAt);
    const billedAt = Date.parse(billed?.createdAt);
    const sentAt = Date.parse(sent?.createdAt);
    if (sent) dispatch.push([createdAt, sentAt]);
    else if (['dispatched', 'delivered'].includes(order.status)) dispatchEvidenceMissing++;

    if (alternate) alternateWorkflow++;
    const preapproved = Number.isFinite(packAt) && approvedAt <= packAt;
    if (preapproved) alreadyPricedAtPacking++;
    const readyToBill = preapproved ? packAt : approvedAt;
    const add = (index, from, to) => {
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
      const missing = shortageItems(order, events, firstPack);
      if (missing === null) packingEvidenceMissing++;
      else {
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
    const hasCorrection = auditCorrection(events) || reviewedOutcome === 'corrected';
    if (hasCorrection || reviewedOutcome === 'clear') reviewed++;
    if (hasCorrection) corrected++;

    if (billed || order.tallyInvoiceNumber || events.some(event => event.eventType === 'challan_billed') || order.status === 'billed_in_tally') {
      billedOrders++;
      const state = tallyInvoiceReconciliation(order, invoiceSource, new Date(now), invoiceStamp);
      invoiceStates[state] = (invoiceStates[state] ?? 0) + 1;
      if (state === 'verified') {
        verifiedInvoices++;
        const detail = tallyInvoiceLineReconciliation(order, invoiceSource, new Date(now), invoiceStamp);
        if (detail.state === 'mismatch') verifiedWithLineDifferences++;
        if (detail.state === 'awaiting_detail') awaitingInvoiceDetail++;
      }
    }
  }

  return {
    pilotStart: input.pilotStart, asOf: input.asOf, started: now >= start,
    cohort: { orders: orders.length, cancelled, completeStandardOrders, alternateWorkflow, alreadyPricedAtPacking },
    orderToFirstDispatch: { ...summary(dispatch), missingEvidence: dispatchEvidenceMissing },
    handoffs: stages.map(({ name, samples, missing }) => ({ name, ...summary(samples), missingEvidence: missing })),
    openOrderAgeing: [...open.values()].sort((a, b) => (b.oldestHours ?? -1) - (a.oldestHours ?? -1))
      .map(group => ({ ...group, oldestHours: group.oldestHours === null ? null : +group.oldestHours.toFixed(2) })),
    orderRework: { ...rate(corrected, reviewed), unreviewed: orders.length - cancelled - reviewed },
    stockShortage: { ...rate(shortageOrders, packedWithEvidence), packingEvidenceMissing,
      items: [...shortages.values()].sort((a, b) => b.orders - a.orders || a.item.localeCompare(b.item)) },
    tallyInvoiceVerification: { ...rate(verifiedInvoices, billedOrders), snapshotFetchedAt: input.snapshotFetchedAt,
      invoiceStates, verifiedWithLineDifferences, awaitingInvoiceDetail },
    handoffChartEligible: completeStandardOrders >= 30,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const reviews = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : {};
    if (!reviews || typeof reviews !== 'object' || Array.isArray(reviews) ||
        Object.values(reviews).some(value => !['clear', 'corrected'].includes(value))) {
      throw new Error('Correction reviews must map order numbers to clear or corrected.');
    }
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    process.stdout.write(JSON.stringify(report(input, reviews), null, 2) + '\n');
  } catch (error) {
    // JSON parse errors can contain order or invoice data. Keep those private.
    process.stderr.write((error instanceof SyntaxError ? 'Could not read the KPI JSON input.' : error.message) + '\n');
    process.exitCode = 1;
  }
}
