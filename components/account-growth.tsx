'use client';

import { useEffect, useState } from 'react';
import { Minus, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { StatusChip } from '@/components/ui/glance';
import { parseGrowthAccount, type GrowthAccount } from '@/lib/growth-account';
import { formatPaise } from '@/lib/wallet-format';

const buttonClass = 'min-h-11 rounded-xl border border-sf-line px-3 text-sm font-bold text-sf-body';
const monthLabel = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const dateLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

export function AccountGrowth({ customerId, customerName, onClose, onLink }: {
  customerId: string; customerName: string; onClose: () => void; onLink: () => void;
}) {
  const [data, setData] = useState<GrowthAccount | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/growth/account?customer=${encodeURIComponent(customerId)}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Growth unavailable');
        const result = parseGrowthAccount(await response.json());
        if (!controller.signal.aborted) setData(result);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    })();
    return () => controller.abort();
  }, [customerId, revision]);

  const close = <button type="button" className={buttonClass} onClick={onClose}>Close</button>;
  if (error) return <div role="alert" className="space-y-2 text-sm text-sf-danger"><p>Growth could not be loaded.</p><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={() => { setError(false); setData(null); setRevision(value => value + 1); }}>Retry</button>{close}</div></div>;
  if (!data) return <p className="text-sm text-sf-muted">Loading growth…</p>;
  if (!data.linked) return <div className="space-y-3 text-sm text-sf-body"><p>No Tally sales linked to this account yet.</p><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={onLink}>Link to Tally</button>{close}</div></div>;

  const previous = data.previousNinetyPaise;
  const last = data.lastNinetyPaise;
  const delta = last - previous;
  const changePercent = Math.round(Math.abs(delta) / previous * 100);
  const maximum = Math.max(0, ...data.monthsPaise);
  return <section aria-label={`Growth for ${customerName}`} className="min-w-0 space-y-3 break-words text-sm text-sf-body">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <p className="min-w-0">Last 90 days {formatPaise(last)} · <span className="text-sf-muted">previous 90 {formatPaise(previous)}</span></p>
      {previous > 0 ? delta === 0 ? <StatusChip icon={Minus} tone="neutral">No change</StatusChip> : <StatusChip icon={delta > 0 ? TrendingUp : TrendingDown} tone={delta > 0 ? 'success' : 'danger'}>{delta > 0 ? '+' : '−'}{changePercent === 0 ? '<1' : changePercent}%</StatusChip> : previous === 0 && last > 0 ? <StatusChip icon={Sparkles} tone="info">New</StatusChip> : null}
    </div>
    <div className="min-w-0 space-y-1">
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The design calls for this labeled group on a generic bar container. */}
      <div role="group" aria-label="Consumables sales by month" className="flex h-10 min-w-0 items-end gap-1">
        {data.months.map((month, index) => {
          const value = data.monthsPaise[index];
          const label = `${monthLabel(month)}: ${formatPaise(value)}`;
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Each CSS chart bar needs an accessible image label without an image source.
          return <span key={month} role="img" title={label} aria-label={label} className="min-w-0 flex-1 rounded-sm bg-sf-info" style={{ height: value > 0 ? `${value / maximum * 40}px` : '2px' }} />;
        })}
      </div>
      <div className="flex justify-between gap-2 text-xs text-sf-muted"><span>{monthLabel(data.months[0])}</span><span>{monthLabel(data.months[11])}</span></div>
    </div>
    {(['falling', 'growing'] as const).map(kind => data[kind].length ? <section key={kind} className="min-w-0 space-y-1">
      <h3 className="font-semibold">{kind === 'falling' ? 'Falling' : 'Growing'}</h3>
      <ul className="min-w-0 space-y-2">{data[kind].map(item => <li key={item.itemKey} className="min-w-0 break-words">
        <span>{item.itemName} · {formatPaise(item.previousNinetyPaise)} → {formatPaise(item.lastNinetyPaise)}</span>{' '}
        <span className={kind === 'falling' ? 'text-sf-danger' : 'text-sf-success'}>{kind === 'falling' ? '−' : '+'}{formatPaise(kind === 'falling' ? item.previousNinetyPaise - item.lastNinetyPaise : item.lastNinetyPaise - item.previousNinetyPaise)}</span>
      </li>)}</ul>
    </section> : null)}
    <p className="text-xs text-sf-muted">Consumables only: Tally sales, returns and credit notes, latest revisions. Last 90 days vs the 90 before. {data.dataThrough ? `Data through ${dateLabel(data.dataThrough)}.` : 'No source data yet.'}</p>
    {close}
  </section>;
}
