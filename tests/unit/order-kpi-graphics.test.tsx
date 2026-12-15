import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { report } from '../../lib/order-kpi';
import { TargetIndicator } from '../../components/order-kpi-graphics';
import { orderKpiTargets } from '../../lib/order-kpi-targets';
import { OrdersGraphic, DispatchGraphic, PerDayGraphic, OrderFillGraphic, ReworkByStepGraphic, HandoffsGraphic, OpenOrdersGraphic, CorrectionsGraphic, ShortagesGraphic, TallyGraphic, statusLabel, orderCount } from '../../components/order-kpi-graphics';

describe('KPI graphics', () => {
  it.each([[95, 100, 'On target'], [94, 100, 'Below target'], [100, 9, 'Too early to judge'], [null, 0, '']] as const)('labels target status %s/%s', (percent, denominator, label) => {
    const html = renderToStaticMarkup(<TargetIndicator rate={{ numerator: 0, denominator, percent }} target={orderKpiTargets.orderFill} />);
    expect(html).toContain('Target 95% or more');
    if (label) expect(html).toContain(label);
    else expect(html).not.toContain('data-target-status');
    if (denominator === 9) expect(html).toContain('based on 9 orders');
  });
  it('shows reviewed coverage and an accessible target equivalent for ticks', () => {
    const html = renderToStaticMarkup(<TargetIndicator rate={{ numerator: 1, denominator: 2, percent: 50 }} target={orderKpiTargets.corrections} reviewed />);
    expect(html).toContain('based on 2 reviewed orders');
    const fill = renderToStaticMarkup(<OrderFillGraphic data={{ lines: { numerator: 19, denominator: 20, percent: 95 }, orders: { numerator: 1, denominator: 1, percent: 100 }, averageLinePercent: 95, evidenceMissing: 0 }} />);
    expect(fill).toContain('data-target-tick');
    expect(fill).toContain('left:95%');
    expect(fill).toContain('Target 95% or more');
  });
  for (const n of [12, 0, 1, 1e12]) {
    const data = report({ pilotStart: '2026-12-15T18:30:00Z', asOf: '2026-12-17T12:00:00Z', orders: [] });
    const timing = { sample: n, medianHours: n, p90Hours: n * 2 };
    const rate = { numerator: n, denominator: n * 2, percent: n ? 50 : null };
    const cases = [
      ['orders', <OrdersGraphic complete={n} />],
      ['dispatch', <DispatchGraphic timing={timing} />],
      ['handoffs', <HandoffsGraphic rows={data.handoffs.map(row => ({ ...row, ...timing }))} />],
      ['open-orders', <OpenOrdersGraphic rows={n ? [{ status: 'awaiting_tally_billing', orders: n, oldestHours: null, missingAge: n }] : []} />],
      ['corrections', <CorrectionsGraphic data={{ ...rate, unreviewed: n }} />],
      ['shortages', <ShortagesGraphic data={{ ...rate, packingEvidenceMissing: 0, items: n ? [{ item: 'Test item', orders: n }] : [] }} />],
      ['tally', <TallyGraphic data={{ ...data.tallyInvoiceVerification, ...rate, invoiceStates: { verified: n, customer_mismatch: n } }} />],
    ] as const;
    for (const [name, component] of cases) it(`${name} with ${n}`, () => {
      const html = renderToStaticMarkup(component);
      expect(html).not.toMatch(/NaN|Infinity|₹|\b(?:price|amount|cost|margin|GP)\b/i);
      if (name === 'dispatch' && !n) expect(html).toBe('');
      else {
        expect(html).toContain(`data-graphic="${name}"`);
        expect(html).toMatch(/role="img" aria-label="[^"]+"/);
      }
      if (!n) expect(html).not.toContain('data-bar');
      for (const match of html.matchAll(/(?:width|left):([\d.]+)%/g)) {
        expect(Number(match[1])).toBeGreaterThanOrEqual(0);
        expect(Number(match[1])).toBeLessThanOrEqual(100);
      }
      if (n && name !== 'dispatch') expect(html).toContain('data-bar');
    });
  }
  it('uses readable status labels and singular order counts', () => {
    expect(statusLabel('awaiting_tally_billing')).toBe('Awaiting Tally billing');
    expect(statusLabel('packed')).toBe('Packed');
    expect(orderCount(1)).toBe('1 order');
    expect(orderCount(2)).toBe('2 orders');
    expect(statusLabel('billing_review')).toBe('Billing review');
    expect(statusLabel('unknown')).toBe('Step not recorded');
  });
  it('renders accessible daily bars, dates, totals and today', () => {
    const rows = Array.from({ length: 14 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, placed: i === 13 ? 18 : 0, dispatched: i === 13 ? 15 : 0 }));
    const html = renderToStaticMarkup(<PerDayGraphic rows={rows} />);
    expect(html).toContain('aria-label="Last 14 days: 18 placed, 15 dispatched"');
    expect(html.match(/<rect /g)).toHaveLength(14);
    expect(html.match(/<circle /g)).toHaveLength(14);
    for (const text of ['1 Dec', '14 Dec', 'Placed', 'Dispatched', 'Today: 18 placed, 15 dispatched']) expect(html).toContain(text);
    const empty = renderToStaticMarkup(<PerDayGraphic rows={rows.map(row => ({ ...row, placed: 0, dispatched: 0 }))} />);
    expect(empty).toContain('No orders yet');
    expect(empty).toContain('Today: 0 placed, 0 dispatched');
    expect(empty).not.toMatch(/NaN|Infinity/);
  });
  it('renders fill evidence and handles no evidence', () => {
    const data = { lines: { numerator: 2, denominator: 3, percent: 66.7 }, averageLinePercent: 83.3,
      orders: { numerator: 0, denominator: 1, percent: 0 }, evidenceMissing: 0 };
    const html = renderToStaticMarkup(<OrderFillGraphic data={data} />);
    for (const text of ['66.7%', 'Lines packed in full: 2 of 3', 'Average line fill 83.3%', 'Orders packed in full: 0 of 1', 'data-bar']) expect(html).toContain(text);
    expect(renderToStaticMarkup(<OrderFillGraphic data={{ ...data, averageLinePercent: null }} />)).not.toContain('Average line fill');
    expect(renderToStaticMarkup(<OrderFillGraphic data={{ ...data, lines: { numerator: 0, denominator: 0, percent: null } }} />)).toBe('<p>No packed orders yet</p>');
  });
  it('shows at most five correction steps with readable labels and bars', () => {
    const rows = ['packed', 'billing_review', 'unknown', 'picked', 'dispatched', 'delivered'].map(step => ({ step, orders: 1 }));
    const html = renderToStaticMarkup(<ReworkByStepGraphic rows={rows} />);
    expect(html).toContain('Corrections by step');
    expect(html).toContain('Billing review');
    expect(html).toContain('Step not recorded');
    expect(html).not.toContain('Delivered');
    expect(html.match(/data-bar/g)).toHaveLength(5);
    expect(html).toContain('role="img" aria-label=');
    expect(renderToStaticMarkup(<ReworkByStepGraphic rows={[]} />)).toBe('');
  });
});
