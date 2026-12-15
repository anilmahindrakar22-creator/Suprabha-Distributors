'use client';

import { useState } from 'react';
import type { GrowthLabMonthRow, GrowthLabMonthsData } from '@/lib/growth-lab-month-types';
import type { GrowthStoppedItem } from '@/lib/growth-stopped-items';
import { barWidths, daysAgoLabel, declinePercent, monthBars } from '@/lib/growth-lab-card';
import { formatPaise } from '@/lib/wallet-format';

const shortDate = (date: string) => new Date(`${date}T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
function stoppedItemLabel(item: GrowthStoppedItem) {
  const quantity = Math.round(item.usualMonthlyQuantity * 1000) / 1000;
  const last = item.lastRatePaise === null ? '' : `, last ${formatPaise(item.lastRatePaise)} on ${shortDate(item.lastBilledOn)}`;
  return `${item.itemName} (usually ${quantity}${item.unit === null ? '' : ` ${item.unit}`}/month${last})`;
}
const button = 'min-h-11 rounded-lg border border-sf-line px-3 text-xs text-sf-brand';

/** One lab in the Call list. */
export function GrowthLabCard({ row, months, filter, items = [], onOpenCustomer }: {
  row: GrowthLabMonthRow; months: string[]; filter: GrowthLabMonthsData['filter'];
  items?: GrowthStoppedItem[]; onOpenCustomer?: (customerId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const heights = monthBars(row.monthsPaise);
  const best = heights.indexOf(Math.max(...heights));
  const highest = heights[best] > 0 && months[best] ? new Date(`${months[best]}-01T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short' }) : 'none';
  const widths = barWidths(row.lastNinetyPaise ?? 0, row.previousNinetyPaise ?? 0);
  return <li className="relative min-w-0 space-y-3 rounded-lg border border-sf-line p-3 text-xs">
    {filter === 'declining' && <span className="absolute right-3 top-3 rounded-full bg-sf-danger-soft px-2 py-1 font-semibold text-sf-danger">−{declinePercent(row.lastNinetyPaise ?? 0, row.previousNinetyPaise ?? 0)}%</span>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-2">
        <p className={`break-words text-sm ${filter === 'declining' ? 'pr-16 sm:pr-0' : ''}`}><strong className="font-semibold">{row.name ?? '(unlinked ledger)'}</strong>{row.town && <span className="text-sf-muted"> · {row.town}</span>}</p>
        {row.lastPurchaseOn && <p className="text-sf-muted">Last bought {shortDate(row.lastPurchaseOn)} · {daysAgoLabel(row.lastPurchaseOn, today)}</p>}
        <svg className="block h-7 w-full" viewBox="0 0 240 28" preserveAspectRatio="none" role="img" aria-label={`Last 12 months: highest ${highest}, ${heights.filter(h => h === 0).length} months with nothing`}>
          {heights.map((height, i) => <rect key={i} x={i * 20 + 2} y={height === 0 ? 27 : 28 - height * .28} width="16" height={height === 0 ? 1 : height * .28} rx="1" className={height === 0 ? 'fill-sf-line' : i === heights.length - 1 ? 'fill-sf-brand' : 'fill-sf-brand/40'} />)}
        </svg>
      </div>
      <div className={`min-w-0 space-y-2 ${filter === 'declining' ? 'sm:pt-8' : ''}`}>
        {filter === 'declining' ? <>
          {([{ label: 'Before (90 days)', value: row.previousNinetyPaise ?? 0, width: widths.before, color: 'bg-sf-line' }, { label: 'Last 90 days', value: row.lastNinetyPaise ?? 0, width: widths.last, color: 'bg-sf-danger' }]).map(bar => <div key={bar.label}>
            <div className="flex flex-wrap justify-between gap-x-2 text-sf-muted"><span>{bar.label}</span><span>{formatPaise(bar.value)}</span></div>
            <div className="mt-1 h-2 rounded bg-sf-soft-2"><div className={`h-2 rounded ${bar.color}`} style={{ width: `${bar.width}%` }} /></div>
          </div>)}
        </> : <div className="flex flex-wrap gap-2">
          {row.usualMonthlyPaise !== undefined && <span className="rounded-full bg-sf-soft-2 px-2 py-1">Usually {formatPaise(Math.round(row.usualMonthlyPaise / 100000) * 100)}k/month</span>}
          {!!row.monthsMissed && <span className="rounded-full bg-sf-soft-2 px-2 py-1">Missed {row.monthsMissed} {row.monthsMissed === 1 ? 'month' : 'months'}</span>}
        </div>}
      </div>
    </div>
    {items.length > 0 && <div className="space-y-1 text-sf-muted"><p>Stopped buying</p><div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {(expanded ? items : items.slice(0, 3)).map(item => <span key={item.itemKey} title={stoppedItemLabel(item)} className="max-w-full break-words rounded-lg bg-sf-soft-2 px-2 py-1">{item.itemName} · last {shortDate(item.lastBilledOn)}</span>)}
      {items.length > 3 && <button type="button" className={button} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Show less' : `+${items.length - 3} more`}</button>}
    </div></div>}
    <div className="flex flex-wrap gap-1.5">
      {row.phone && <a className={`${button} inline-flex items-center`} href={`tel:${row.phone}`}>Call</a>}
      {row.customerId && <button type="button" className={button} disabled={!onOpenCustomer} onClick={() => onOpenCustomer?.(row.customerId!)}>Open customer</button>}
    </div>
  </li>;
}
