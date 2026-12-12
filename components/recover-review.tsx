'use client';

import { useEffect, useState } from 'react';
import { parseGrowthAccount, type GrowthAccount, type GrowthAccountItem } from '@/lib/growth-account';
import { formatTodayPaise } from '@/lib/today';

const money = (paise: number) => `${paise < 0 ? '−' : ''}${formatTodayPaise(Math.abs(paise))}`;
const itemLabel = (item: GrowthAccountItem) => `${item.itemName} · ${money(item.previousNinetyPaise)} → ${money(item.lastNinetyPaise)}`;
const dateLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const buttonClass = 'min-h-11 rounded-xl border border-sf-line px-3 text-xs font-semibold text-sf-ink disabled:opacity-50';

export function RecoverReview({ customerId, customerName, expanded, panelId, busy, terminal, onStart, onOpenWallet, onClose }: {
  customerId: string; customerName: string; expanded: boolean; panelId: string; busy: boolean; terminal: boolean;
  onStart: () => void; onOpenWallet: () => void; onClose: () => void;
}) {
  const [data, setData] = useState<GrowthAccount | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setFailed(false);
    void (async () => {
      try {
        const response = await fetch(`/api/growth/account?customer=${encodeURIComponent(customerId)}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Items unavailable');
        const parsed = parseGrowthAccount(await response.json());
        if (!controller.signal.aborted) setData(parsed);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [customerId]);

  return <div className="min-w-0 space-y-2 break-words text-sm text-sf-ink [overflow-wrap:anywhere]">
    {failed ? <p className="mt-2 text-xs text-sf-muted">Items could not be loaded.</p> : !expanded && data && <div className="mt-2 min-w-0 space-y-1">
      <p className="text-xs text-sf-muted">Falling items · last 90 days vs the 90 before</p>
      {data.falling.length ? <ul className="min-w-0 space-y-1 text-xs">{data.falling.slice(0, 3).map(item => <li key={item.itemKey}>{itemLabel(item)}</li>)}</ul>
        : <p className="text-xs text-sf-muted">No falling items in the last 90 days.</p>}
    </div>}
    {expanded && <section id={panelId} aria-label={`Recover review for ${customerName}`} className="min-w-0 space-y-3 border-t border-sf-line pt-3">
      {data && <>
        <p className="text-xs text-sf-muted">Card figures: all sales a month, usual vs recent full months. Below: consumables only, 90-day totals.</p>
        {data.falling.length ? <ul className="min-w-0 space-y-2">{data.falling.map(item => <li key={item.itemKey}>
          <p>{itemLabel(item)}</p>
          {item.lastBoughtOn && <p className="text-xs text-sf-muted">last bought {dateLabel(item.lastBoughtOn)}</p>}
        </li>)}</ul> : <p className="text-xs text-sf-muted">No falling items in the last 90 days.</p>}
        <p>Last 90 days {money(data.lastNinetyPaise)} · previous 90 days {money(data.previousNinetyPaise)}</p>
        <p className="text-xs text-sf-muted">Consumables only · data through {data.dataThrough ? dateLabel(data.dataThrough) : 'unknown'}</p>
      </>}
      <div className="flex min-w-0 flex-wrap gap-2">
        {!terminal && <button type="button" className="min-h-11 rounded-xl bg-sf-brand px-3 text-xs font-semibold text-white disabled:opacity-50" disabled={busy || !data} onClick={onStart}>Start follow-up</button>}
        <button type="button" className={buttonClass} onClick={onOpenWallet}>Open in Wallet</button>
        <button type="button" className={buttonClass} onClick={onClose}>Close</button>
      </div>
    </section>}
  </div>;
}
