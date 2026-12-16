import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { report } from '../../lib/order-kpi';
import { TargetIndicator, perDayWeekday, perDayScale, perDayBarHeight, perDayAverage } from '../../components/order-kpi-graphics';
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
    expect(data.balancesWaiting).toEqual({ count: 0, oldestDays: null });
    const timing = { sample: n, medianHours: n, p90Hours: n * 2, speedBands: data.orderToFirstDispatch.speedBands.map((row, i) => ({ ...row, orders: i === 0 ? n : 0 })) };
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
  it('renders dispatch headlines, stable band counts and an accessible summary', () => {
    const timing = { sample: 10, medianHours: 5.5, p90Hours: 55.2, speedBands: [
      { band: 'under_4h' as const, orders: 3 }, { band: 'under_24h' as const, orders: 5 },
      { band: 'under_48h' as const, orders: 0 }, { band: 'over_48h' as const, orders: 2 },
    ] };
    const html = renderToStaticMarkup(<DispatchGraphic timing={timing} />);
    for (const text of ['Typical', '9 in 10', '5.5 h', '2.3 days', 'typical order (median)', 'orders leave within this time']) expect(html).toContain(text);
    const summary = html.match(/aria-label="([^"]+)"/)![1];
    for (const text of ['Under 4 hours: 3', '4 to 24 hours: 5', '1 to 2 days: 0', 'Over 2 days: 2']) {
      expect(html).toContain(`>${text}</span>`);
      expect(summary).toContain(text);
    }
    expect(html.match(/text-2xl font-bold/g)).toHaveLength(2);
    expect(html).toContain('bg-sf-brand/60');
    expect(html).toContain('bg-sf-warning/60');
    expect(html).toContain('width:30%');
    expect(html).toContain('width:50%');
    expect(html).toContain('width:20%');
    expect(renderToStaticMarkup(<DispatchGraphic timing={{ ...timing, sample: 0, speedBands: timing.speedBands.map(row => ({ ...row, orders: 0 })) }} />)).toBe('');
  });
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
    expect(html).toContain('aria-label="Last 14 days: 18 placed · 15 dispatched;');
    expect(html.match(/data-day-group=/g)).toHaveLength(14);
    expect(html.match(/data-day-bar=/g)).toHaveLength(28);
    expect(html).toContain('data-day-layout="full"');
    expect(html).toContain('repeat(14, minmax(0, 1fr))');
    expect(html).toContain('Average 1.3 placed a day');
    expect(html.match(/data-count-label/g)).toHaveLength(2);
    expect(html).toContain('<table class="sr-only">');
    expect(html.match(/<tr>/g)).toHaveLength(15);
    for (const text of ['1 Dec', '14 Dec', 'Placed', 'Dispatched', 'Today: 18 placed, 15 dispatched']) expect(html).toContain(text);
    const empty = renderToStaticMarkup(<PerDayGraphic rows={rows.map(row => ({ ...row, placed: 0, dispatched: 0 }))} />);
    expect(empty).toContain('No orders yet');
    expect(empty).toContain('Today: 0 placed, 0 dispatched');
    expect(empty).not.toMatch(/NaN|Infinity/);
  });
  it('keeps small daily series left aligned with paired hollow bars and a navigable table', () => {
    const rows = [{ day: '2026-12-16', placed: 12, dispatched: 3 }, { day: '2026-12-20', placed: 0, dispatched: 0 }];
    const html = renderToStaticMarkup(<PerDayGraphic rows={rows} />);
    expect(html).toContain('data-day-layout="left"');
    expect(html).toContain('repeat(2, minmax(0, 36px))');
    expect(html.match(/data-day-group=/g)).toHaveLength(rows.length);
    expect(html).toMatch(/data-day-bar="dispatched"[^>]+border border-sf-body bg-transparent/);
    expect(html.match(/data-count-label/g)).toHaveLength(2);
    expect(html.match(/height:1px/g)).toHaveLength(2);
    expect(html).toContain('>W</div>');
    expect(html).toContain('>S</div>');
    expect(html).toContain('data-scale-max');
    expect(html).toContain('Last 2 days: 12 placed · 3 dispatched');
    expect(html).not.toContain('Average');
    expect(html).toContain('<th scope="col">Day</th>');
    expect(html).toContain('<th scope="row">2026-12-16</th><td>12</td><td>3</td>');
    expect(html.match(/<tr>/g)).toHaveLength(3);
    expect(html).toContain('rounded bg-sf-brand/5');
    const three = renderToStaticMarkup(<PerDayGraphic rows={[...rows, { day: '2026-12-21', placed: 1, dispatched: 0 }]} />);
    expect(three).toContain('Average 4.3 placed a day');
    expect(renderToStaticMarkup(<PerDayGraphic rows={[]} />)).toContain('No orders yet');
  });
  it('calculates India weekdays, a shared scale, bounded bar heights and daily averages', () => {
    expect(perDayWeekday('2026-12-16')).toBe('W');
    expect(perDayWeekday('2026-12-20')).toBe('S');
    expect(perDayScale([])).toBe(1);
    expect(perDayScale([{ day: '2026-12-16', placed: 3, dispatched: 12 }])).toBe(12);
    expect(perDayBarHeight(3, 12)).toBe(22);
    expect(perDayBarHeight(12, 12)).toBe(88);
    expect(perDayBarHeight(0, 1)).toBe(0);
    expect(perDayBarHeight(-1, 1)).toBe(0);
    expect(perDayBarHeight(20, 12)).toBe(88);
    expect(perDayAverage([])).toBe('0.0');
    expect(perDayAverage([{ day: '2026-12-16', placed: 1, dispatched: 12 }, { day: '2026-12-17', placed: 0, dispatched: 0 }])).toBe('0.5');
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
