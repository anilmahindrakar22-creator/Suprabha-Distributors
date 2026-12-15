import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { report } from '../../lib/order-kpi';
import { OrdersGraphic, DispatchGraphic, HandoffsGraphic, OpenOrdersGraphic, CorrectionsGraphic, ShortagesGraphic, TallyGraphic, statusLabel, orderCount } from '../../components/order-kpi-graphics';

describe('KPI graphics', () => {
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
  });
});
