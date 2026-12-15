import type { ReactNode } from 'react';
import { orderKpiLabels, type OrderKpiReport } from '@/lib/order-kpi';

export const orderNoun = (count: number) => count === 1 ? 'order' : 'orders';
export const orderCount = (count: number) => `${count} ${orderNoun(count)}`;
export const kpiHours = (value: number | null) => value === null ? '—' : value < 48 ? `${+value.toFixed(1)} h` : `${+(value / 24).toFixed(1)} days`;
export const kpiLabel = (value: string) => orderKpiLabels[value as keyof typeof orderKpiLabels] ?? value.replaceAll('_', ' ');
export function statusLabel(value: string) {
  const words = value.replaceAll('_', ' ').replace(/\btally\b/gi, 'Tally');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const safe = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;
const width = (value: number, total: number) => `${total > 0 ? Math.min(100, Math.max(0, safe(value) / total * 100)) : 0}%`;
function Graphic({ name, summary, children }: { name: string; summary: string; children?: ReactNode }) {
  // A composite CSS graphic needs one accessible name for its shapes and legend.
  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
  return <div data-graphic={name} role="img" aria-label={summary} className="min-w-0 space-y-2 text-xs">{children}</div>;
}
function Bar({ value, total }: { value: number; total: number }) {
  return total > 0 ? <div data-bar className="h-2 overflow-hidden rounded bg-sf-line"><div className="h-full bg-sf-brand" style={{ width: width(value, total) }} /></div> : null;
}
type Segment = { label: string; count: number; tone?: 'warning' | 'muted' };
function Segments({ rows, total }: { rows: Segment[]; total: number }) {
  return <>{total > 0 ? <div data-bar className="flex h-2 overflow-hidden rounded bg-sf-line">{rows.map((row, index) => {
    const remaining = Math.max(0, 100 - rows.slice(0, index).reduce((sum, previous) => sum + Number.parseFloat(width(previous.count, total)), 0));
    const size = Math.min(remaining, Number.parseFloat(width(row.count, total)));
    return <div key={row.label} className={row.tone === 'warning' ? 'bg-sf-warning' : row.tone === 'muted' ? 'bg-sf-brand/20' : 'bg-sf-brand'} style={{ width: `${size}%` }} />;
  })}</div> : null}<div className="flex flex-wrap gap-x-3 gap-y-1">{rows.map(row => <span key={row.label}>{row.label}: {row.count}</span>)}</div></>;
}
export function OrdersGraphic({ complete }: { complete: number }) {
  return <Graphic name="orders" summary={`${orderCount(complete)} with every step recorded toward 30 orders`}><Bar value={complete} total={complete > 0 ? 30 : 0} /></Graphic>;
}
type Timing = { sample: number; medianHours: number | null; p90Hours: number | null };
export function DispatchGraphic({ timing }: { timing: Timing }) {
  if (!timing.sample) return null;
  const max = safe(timing.p90Hours ?? 0) * 1.15;
  return <Graphic name="dispatch" summary={`First dispatch median ${kpiHours(timing.medianHours)}, p90 ${kpiHours(timing.p90Hours)}`}>
    {max > 0 ? <div data-bar className="relative mx-1 h-3"><div className="absolute inset-x-0 top-1.5 border-t border-sf-line" /><span className="absolute top-0.5 h-2 w-2 -translate-x-1/2 rounded-full bg-sf-brand" style={{ left: width(timing.medianHours ?? 0, max) }} /><span className="absolute top-0.5 h-2 w-2 -translate-x-1/2 rounded-full border border-sf-brand bg-sf-surface" style={{ left: width(timing.p90Hours ?? 0, max) }} /></div> : null}
    <div className="flex flex-wrap justify-between gap-2 text-sf-muted"><span>0 h</span><span>● Median {kpiHours(timing.medianHours)}</span><span>○ p90 {kpiHours(timing.p90Hours)}</span><span>{kpiHours(max)}</span></div>
  </Graphic>;
}
export function HandoffsGraphic({ rows }: { rows: OrderKpiReport['handoffs'] }) {
  const max = Math.max(0, ...rows.filter(row => row.sample > 0).map(row => safe(row.p90Hours ?? 0)));
  return <Graphic name="handoffs" summary={rows.map(row => `${kpiLabel(row.name)}: ${row.sample ? `median ${kpiHours(row.medianHours)}, p90 ${kpiHours(row.p90Hours)}` : 'No data yet'}`).join('; ')}>
    {rows.map(row => <div key={row.name} className="space-y-1"><p className="font-semibold">{kpiLabel(row.name)}</p><p>Median {kpiHours(row.medianHours)} · p90 {kpiHours(row.p90Hours)} · n {row.sample} · {row.missingEvidence} missing</p>{row.sample ? max > 0 ? <div data-bar className="relative h-2 rounded bg-sf-line"><div className="h-2 rounded bg-sf-brand" style={{ width: width(row.medianHours ?? 0, max) }} /><span className="absolute top-0 h-2 border-l border-sf-brand" style={{ left: width(row.p90Hours ?? 0, max) }} /></div> : null : <p className="text-sf-muted">No data yet</p>}</div>)}
  </Graphic>;
}
export function OpenOrdersGraphic({ rows }: { rows: OrderKpiReport['openOrderAgeing'] }) {
  const max = Math.max(0, ...rows.map(row => safe(row.orders)));
  const describe = (row: typeof rows[number]) => `${statusLabel(row.status)}: ${orderCount(row.orders)} · ${row.oldestHours === null ? 'age unknown' : `oldest ${kpiHours(row.oldestHours)}`} · ${row.missingAge} missing age`;
  return <Graphic name="open-orders" summary={rows.map(describe).join('; ') || 'No open orders'}>{rows.map(row => <div key={row.status}><p>{describe(row)}</p><div className="flex items-center gap-2"><div className="min-w-0 flex-1"><Bar value={row.orders} total={max} /></div><span>{row.orders}</span></div></div>)}</Graphic>;
}
export function CorrectionsGraphic({ data }: { data: OrderKpiReport['orderRework'] }) {
  const rows: Segment[] = [{ label: 'Corrected', count: data.numerator, tone: 'warning' }, { label: 'Reviewed and clear', count: Math.max(0, data.denominator - data.numerator) }, { label: 'Not reviewed', count: data.unreviewed, tone: 'muted' }];
  return <Graphic name="corrections" summary={rows.map(row => `${row.label}: ${row.count}`).join('; ')}><Segments rows={rows} total={data.denominator > 0 ? data.denominator + data.unreviewed : 0} /></Graphic>;
}
export function ShortagesGraphic({ data }: { data: OrderKpiReport['stockShortage'] }) {
  const items = data.items.slice(0, 5);
  const max = Math.max(0, ...items.map(row => safe(row.orders)));
  const rows: Segment[] = [{ label: 'Packed complete', count: Math.max(0, data.denominator - data.numerator) }, { label: 'Packed short', count: data.numerator, tone: 'warning' }];
  return <Graphic name="shortages" summary={[...rows.map(row => `${row.label}: ${row.count}`), ...items.map(row => `${row.item}: ${orderCount(row.orders)}`)].join('; ')}><Segments rows={rows} total={data.denominator} />{items.map(row => <div key={row.item}><p>{row.item}: {orderCount(row.orders)}</p><Bar value={row.orders} total={data.denominator > 0 ? max : 0} /></div>)}</Graphic>;
}
export function TallyGraphic({ data }: { data: OrderKpiReport['tallyInvoiceVerification'] }) {
  const rows: Segment[] = [{ label: kpiLabel('verified'), count: data.invoiceStates.verified ?? data.numerator }, ...Object.entries(data.invoiceStates).filter(([state]) => state !== 'verified').map(([state, count]) => ({ label: kpiLabel(state), count, tone: 'warning' as const }))];
  return <Graphic name="tally" summary={rows.map(row => `${row.label}: ${row.count}`).join('; ')}><Segments rows={rows} total={data.denominator} /></Graphic>;
}
