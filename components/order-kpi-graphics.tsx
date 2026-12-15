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
type Segment = { label: string; count: number; tone?: 'warning' | 'muted' | 'brand-soft' | 'warning-soft' };
function Segments({ rows, total, target }: { rows: Segment[]; total: number; target?: number }) {
  return <>{total > 0 ? <div data-bar className="relative flex h-2 overflow-hidden rounded bg-sf-line">{rows.map((row, index) => {
    const remaining = Math.max(0, 100 - rows.slice(0, index).reduce((sum, previous) => sum + Number.parseFloat(width(previous.count, total)), 0));
    const size = Math.min(remaining, Number.parseFloat(width(row.count, total)));
    return <div key={row.label} className={row.tone === 'warning' ? 'bg-sf-warning' : row.tone === 'muted' ? 'bg-sf-brand/20' : row.tone === 'brand-soft' ? 'bg-sf-brand/60' : row.tone === 'warning-soft' ? 'bg-sf-warning/60' : 'bg-sf-brand'} style={{ width: `${size}%` }} />;
  })}{target !== undefined ? <TargetTick percent={target} /> : null}</div> : null}<div className="flex flex-wrap gap-x-3 gap-y-1">{rows.map(row => <span key={row.label}>{row.label}: {row.count}</span>)}</div></>;
}
export function OrdersGraphic({ complete }: { complete: number }) {
  return <Graphic name="orders" summary={`${orderCount(complete)} with every step recorded toward 30 orders`}><Bar value={complete} total={complete > 0 ? 30 : 0} /></Graphic>;
}
type Timing = Pick<OrderKpiReport['orderToFirstDispatch'], 'sample' | 'medianHours' | 'p90Hours' | 'speedBands'>;
export function DispatchGraphic({ timing }: { timing: Timing }) {
  if (!timing.sample) return null;
  const tones = [undefined, 'brand-soft', 'warning-soft', 'warning'] as const;
  const rows: Segment[] = timing.speedBands.map((row, index) => ({ label: kpiLabel(row.band), count: row.orders, tone: tones[index] }));
  return <Graphic name="dispatch" summary={`First dispatch: Typical ${kpiHours(timing.medianHours)} (median); 9 in 10 orders leave within ${kpiHours(timing.p90Hours)}; ${rows.map(row => `${row.label}: ${row.count}`).join('; ')}`}>
    <div className="flex flex-wrap gap-x-6 gap-y-3">
      <div className="min-w-0 flex-1 basis-36"><p className="font-semibold">Typical</p><p className="text-2xl font-bold">{kpiHours(timing.medianHours)}</p><p className="text-xs text-sf-muted">typical order (median)</p></div>
      <div className="min-w-0 flex-1 basis-36"><p className="font-semibold">9 in 10</p><p className="text-2xl font-bold">{kpiHours(timing.p90Hours)}</p><p className="text-xs text-sf-muted">orders leave within this time</p></div>
    </div>
    <Segments rows={rows} total={timing.sample} />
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
export const perDayWeekday = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${day}T00:00:00Z`)).charAt(0);
export const perDayScale = (rows: OrderKpiReport['perDay']) => Math.max(1, ...rows.flatMap(row => [safe(row.placed), safe(row.dispatched)]));
export const perDayBarHeight = (value: number, scale: number) => Math.min(88, safe(value) / Math.max(1, safe(scale)) * 88);
export const perDayAverage = (rows: OrderKpiReport['perDay']) => (rows.length ? rows.reduce((sum, row) => sum + safe(row.placed), 0) / rows.length : 0).toFixed(1);
export function PerDayGraphic({ rows }: { rows: OrderKpiReport['perDay'] }) {
  const placed = rows.reduce((sum, row) => sum + row.placed, 0);
  const dispatched = rows.reduce((sum, row) => sum + row.dispatched, 0);
  const max = perDayScale(rows);
  const dateLabel = (day: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(day + 'T00:00:00Z'));
  const today = rows.at(-1);
  const summary = `Last ${rows.length} days: ${placed} placed · ${dispatched} dispatched`;
  const average = rows.length >= 3 ? `Average ${perDayAverage(rows)} placed a day` : '';
  return <>
    <Graphic name="per-day" summary={[summary, average, !placed && !dispatched ? 'No orders yet' : '', ...rows.map(row => `${dateLabel(row.day)}: ${row.placed} placed, ${row.dispatched} dispatched`)].filter(Boolean).join('; ')}>
      <div aria-hidden="true" className="flex items-center gap-3"><span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 bg-teal-600" />Placed</span><span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 border border-sf-body bg-transparent" />Dispatched</span></div>
      <div aria-hidden="true" className="relative pl-6 pt-5">
        <span data-scale-max className="absolute left-0 top-5 -translate-y-1/2 text-[10px] text-sf-muted">{max}</span>
        <div className="absolute left-6 right-0 top-5 border-t border-sf-line" />
        <div className="absolute left-6 right-0 top-[108px] border-t border-sf-line" />
        <div data-day-layout={rows.length < 14 ? 'left' : 'full'} className="grid" style={{ gridTemplateColumns: `repeat(${Math.max(1, rows.length)}, minmax(0, ${rows.length < 14 ? '36px' : '1fr'}))` }}>
        {rows.map((row, index) => {
          const last = index === rows.length - 1;
          return <div data-day-group={row.day} key={row.day} className={`relative min-w-0 ${last ? 'rounded bg-sf-brand/5' : ''}`}>
            <div className="mx-auto flex h-[88px] w-full max-w-[36px] items-end justify-center gap-0.5 px-0.5">
              {(['placed', 'dispatched'] as const).map(kind => <div key={kind} data-day-bar={kind} className={`relative min-w-0 flex-1 ${kind === 'placed' ? 'bg-teal-600' : 'border border-sf-body bg-transparent'}`} style={{ height: row[kind] > 0 ? perDayBarHeight(row[kind], max) : 1 }}>
                {row[kind] > 0 ? <span data-count-label className="absolute -top-4 left-1/2 -translate-x-1/2 text-[10px] leading-3">{row[kind]}</span> : null}
              </div>)}
            </div>
            <div className="pt-1 text-center text-[10px]">{perDayWeekday(row.day)}</div>
            <div className="relative h-4">{index === 0 || last ? <span className={`absolute whitespace-nowrap text-[10px] ${index === 0 ? 'left-0' : 'right-0'}`}>{dateLabel(row.day)}</span> : null}</div>
          </div>;
        })}
        </div>
      </div>
    </Graphic>
    <table className="sr-only"><caption>Orders per day</caption><thead><tr><th scope="col">Day</th><th scope="col">Placed</th><th scope="col">Dispatched</th></tr></thead><tbody>{rows.map(row => <tr key={row.day}><th scope="row">{row.day}</th><td>{row.placed}</td><td>{row.dispatched}</td></tr>)}</tbody></table>
    <p>{summary}</p>
    {average ? <p>{average}</p> : null}
    {!placed && !dispatched ? <p>No orders yet</p> : null}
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
