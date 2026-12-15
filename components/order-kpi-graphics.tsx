import type { ReactNode } from 'react';
import { orderKpiTargets, targetStatus, targetText } from '@/lib/order-kpi-targets';
import { orderKpiLabels, type OrderKpiReport } from '@/lib/order-kpi';

export const orderNoun = (count: number) => count === 1 ? 'order' : 'orders';
export const orderCount = (count: number) => `${count} ${orderNoun(count)}`;
export const kpiHours = (value: number | null) => value === null ? '—' : value < 48 ? `${+value.toFixed(1)} h` : `${+(value / 24).toFixed(1)} days`;
export const kpiLabel = (value: string) => orderKpiLabels[value as keyof typeof orderKpiLabels] ?? value.replaceAll('_', ' ');
export function statusLabel(value: string) {
  if (value in orderKpiLabels) return kpiLabel(value);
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
export function TargetIndicator({ rate, target, reviewed = false }: { rate: { numerator: number; denominator: number; percent: number | null }; target: { percent: number; direction: 'min' | 'max' }; reviewed?: boolean }) {
  const status = targetStatus(rate, target);
  const tone = status === 'met' ? 'bg-sf-success-soft text-sf-success' : status === 'missed' ? 'bg-sf-warning-soft text-sf-warning' : 'bg-sf-line text-sf-muted';
  return <div className="space-y-1 text-xs"><p className="text-sf-muted">{targetText(target)}</p>{status !== 'no_data' ? <div className="flex flex-wrap items-center gap-1"><span data-target-status={status} className={`rounded-full px-2 py-0.5 ${tone}`}>{status === 'met' ? 'On target' : status === 'missed' ? 'Below target' : 'Too early to judge'}</span>{reviewed || status === 'too_early' ? <span className="text-sf-muted">based on {rate.denominator} {reviewed ? 'reviewed ' : ''}{orderNoun(rate.denominator)}</span> : null}</div> : null}</div>;
}
function TargetTick({ percent }: { percent: number }) {
  return <span data-target-tick aria-hidden="true" className="absolute inset-y-0 border-l-2 border-sf-body" style={{ left: `${percent}%` }} />;
}
function Bar({ value, total, target }: { value: number; total: number; target?: number }) {
  return total > 0 ? <div data-bar className="relative h-2 overflow-hidden rounded bg-sf-line"><div className="h-full bg-sf-brand" style={{ width: width(value, total) }} />{target !== undefined ? <TargetTick percent={target} /> : null}</div> : null;
}
type Segment = { label: string; count: number; tone?: 'warning' | 'muted' };
function Segments({ rows, total, target }: { rows: Segment[]; total: number; target?: number }) {
  return <>{total > 0 ? <div data-bar className="relative flex h-2 overflow-hidden rounded bg-sf-line">{rows.map((row, index) => {
    const remaining = Math.max(0, 100 - rows.slice(0, index).reduce((sum, previous) => sum + Number.parseFloat(width(previous.count, total)), 0));
    const size = Math.min(remaining, Number.parseFloat(width(row.count, total)));
    return <div key={row.label} className={row.tone === 'warning' ? 'bg-sf-warning' : row.tone === 'muted' ? 'bg-sf-brand/20' : 'bg-sf-brand'} style={{ width: `${size}%` }} />;
  })}{target !== undefined ? <TargetTick percent={target} /> : null}</div> : null}<div className="flex flex-wrap gap-x-3 gap-y-1">{rows.map(row => <span key={row.label}>{row.label}: {row.count}</span>)}</div></>;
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
export function ReworkByStepGraphic({ rows }: { rows: OrderKpiReport['reworkByStep'] }) {
  const steps = rows.slice(0, 5);
  const max = Math.max(0, ...steps.map(row => safe(row.orders)));
  if (!max) return null;
  return <Graphic name="rework-by-step" summary={steps.map(row => `${statusLabel(row.step)}: ${orderCount(row.orders)}`).join('; ')}>
    <p className="font-semibold">Corrections by step</p>
    {steps.map(row => <div key={row.step}><div className="flex justify-between gap-2"><span>{statusLabel(row.step)}</span><span>{row.orders}</span></div><Bar value={row.orders} total={max} /></div>)}
  </Graphic>;
}
export function OrderFillGraphic({ data }: { data: OrderKpiReport['orderFill'] }) {
  if (!data.lines.denominator) return <p>No packed orders yet</p>;
  const summary = `Lines packed in full: ${data.lines.numerator} of ${data.lines.denominator}; ${data.lines.percent}%` +
    (data.averageLinePercent === null ? '' : `; Average line fill ${data.averageLinePercent}%`) +
    `; Orders packed in full: ${data.orders.numerator} of ${data.orders.denominator}`;
  return <>
    <p className="text-2xl font-bold">{data.lines.percent}%</p>
    <TargetIndicator rate={data.lines} target={orderKpiTargets.orderFill} />
    <Graphic name="order-fill" summary={summary}>
    <p>Lines packed in full: {data.lines.numerator} of {data.lines.denominator}</p>
    <Bar value={data.lines.numerator} total={data.lines.denominator} target={orderKpiTargets.orderFill.percent} />
    {data.averageLinePercent !== null ? <p>Average line fill {data.averageLinePercent}%</p> : null}
    <p>Orders packed in full: {data.orders.numerator} of {data.orders.denominator}</p>
  </Graphic></>;
}
export function PerDayGraphic({ rows }: { rows: OrderKpiReport['perDay'] }) {
  const placed = rows.reduce((sum, row) => sum + row.placed, 0);
  const dispatched = rows.reduce((sum, row) => sum + row.dispatched, 0);
  const max = Math.max(1, ...rows.flatMap(row => [safe(row.placed), safe(row.dispatched)]));
  const dateLabel = (day: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(day + 'T00:00:00Z'));
  const today = rows.at(-1);
  return <>
    <Graphic name="per-day" summary={`Last ${rows.length} days: ${placed} placed, ${dispatched} dispatched`}>
      <svg viewBox="0 0 280 90" aria-hidden="true" className="w-full">
        {rows.map((row, index) => {
          const slot = 280 / rows.length;
          const x = index * slot + slot / 2;
          return <g key={row.day}>
            <rect x={x - 6} y={80 - safe(row.placed) / max * 72} width="12" height={safe(row.placed) / max * 72} fill="#0d9488" />
            <circle cx={x} cy={80 - safe(row.dispatched) / max * 72} r="3" fill="#134e4a" />
          </g>;
        })}
      </svg>
      <p><span className="text-teal-600">Placed</span> / <span className="text-teal-900">Dispatched</span></p>
      {today ? <div className="flex justify-between"><span>{dateLabel(rows[0].day)}</span><span>{dateLabel(today.day)}</span></div> : null}
    </Graphic>
    {!placed ? <p>No orders yet</p> : null}
    <p>Today: {today?.placed ?? 0} placed, {today?.dispatched ?? 0} dispatched</p>
  </>;
}
export function ShortagesGraphic({ data }: { data: OrderKpiReport['stockShortage'] }) {
  const items = data.items.slice(0, 5);
  const max = Math.max(0, ...items.map(row => safe(row.orders)));
  const rows: Segment[] = [{ label: 'Packed complete', count: Math.max(0, data.denominator - data.numerator) }, { label: 'Packed short', count: data.numerator, tone: 'warning' }];
  return <Graphic name="shortages" summary={[...rows.map(row => `${row.label}: ${row.count}`), ...items.map(row => `${row.item}: ${orderCount(row.orders)}`)].join('; ')}><Segments rows={rows} total={data.denominator} />{items.map(row => <div key={row.item}><p>{row.item}: {orderCount(row.orders)}</p><Bar value={row.orders} total={data.denominator > 0 ? max : 0} /></div>)}</Graphic>;
}
export function TallyGraphic({ data }: { data: OrderKpiReport['tallyInvoiceVerification'] }) {
  const rows: Segment[] = [{ label: kpiLabel('verified'), count: data.invoiceStates.verified ?? data.numerator }, ...Object.entries(data.invoiceStates).filter(([state]) => state !== 'verified').map(([state, count]) => ({ label: kpiLabel(state), count, tone: 'warning' as const }))];
  return <Graphic name="tally" summary={rows.map(row => `${row.label}: ${row.count}`).join('; ')}><Segments rows={rows} total={data.denominator} target={orderKpiTargets.tallyVerified.percent} /></Graphic>;
}
