'use client';

import { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { parseWeek, weekButtonLabel, weekButtonText, weekChip, type WeekResponse, type WeekRow } from '@/lib/this-week';

/** Accounts → Signals this week: the labs that need action now, one reason and one button each. One request; the server merges. */
export function ThisWeek({ refreshKey = '', onOpen, onOpenSignals }: { refreshKey?: string; onOpen: (row: WeekRow) => void; onOpenSignals: () => void }) {
  const [data, setData] = useState<WeekResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch('/api/accounts/week', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
        if ([401, 403, 404].includes(response.status)) { if (!controller.signal.aborted) setUnavailable(true); return; }
        if (!response.ok) throw new Error('Signals this week could not load');
        const parsed = parseWeek(await response.json());
        if (!controller.signal.aborted) { setData(parsed); setFailed(false); }
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }
    void refresh();
    return () => controller.abort();
  }, [revision, refreshKey]);
  if (unavailable) return null;
  const retry = <button type="button" aria-label="Try this week again" className="min-h-11 px-2 font-semibold text-sf-ink underline" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>Try again</button>;
  const empty = !!data && data.rows.length === 0 && data.partial.length === 0 && !failed;
  if (empty && data) {
    if (data.signalsTotal === 0) return null;
    return <section aria-label="Signals this week" data-sidebar={false} className="flex h-11 items-center gap-3 text-sm text-sf-muted">
      <span>Signals this week: nothing due</span>
      <button type="button" aria-label="Open all instrument signals" onClick={onOpenSignals} className="min-h-11 text-xs text-sf-ink underline">All signals ({data.signalsTotal})</button>
    </section>;
  }
  const overdue = data?.rows.filter(row => row.reason.endsWith('overdue')).length ?? 0;
  return <section aria-label="Signals this week" data-sidebar={true} className="min-w-0 rounded-2xl border border-sf-line bg-white lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100dvh-8rem)] lg:overflow-y-auto">
    <button type="button" aria-label="Signals this week" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)} className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-semibold text-sf-ink lg:hidden">
      <span>Signals this week · {data ? data.rows.length + data.more : !failed ? <output aria-label="Loading signals this week" className="inline-block h-3 w-6 animate-pulse rounded bg-sf-soft-2" /> : null}</span>
      {overdue > 0 ? <span className="rounded-full bg-sf-danger-soft px-2 py-0.5 text-xs text-sf-danger">{overdue} overdue</span> : null}
      <ChevronDown aria-hidden="true" size={16} className={`ml-auto shrink-0 ${expanded ? 'rotate-180' : ''}`} />
    </button>
    <h2 className="hidden min-h-11 items-center px-3 text-[15px] font-semibold text-sf-ink lg:flex">Signals this week</h2>
    <div id={panelId} className={`${expanded ? 'block' : 'hidden'} space-y-2 p-3 lg:block`}>
    {!data && !failed ? <output aria-label="Loading signals this week" className="hidden space-y-2 lg:block"><span className="block h-4 w-3/4 animate-pulse rounded bg-sf-soft-2" /><span className="block h-4 w-1/2 animate-pulse rounded bg-sf-soft-2" /></output> : null}
    {failed || (data && data.partial.length > 0) ? <p className="text-sm text-sf-muted">Some items could not load. {retry}</p> : null}
    {data && data.rows.length === 0 && data.partial.length === 0 ? <p className="text-sm text-sf-muted">Nothing due this week.</p> : null}
    {data && data.rows.length > 0 ? <ul aria-label="Signals this week list" className="space-y-2">
      {data.rows.map(row => <li key={row.customerId} className="min-w-0 rounded-2xl border border-sf-line bg-white p-3 sm:flex sm:items-center sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <p className="truncate text-sm font-semibold leading-5 text-sf-ink">{row.customerName}</p>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${row.reason.endsWith('overdue') ? 'bg-sf-danger-soft text-sf-danger' : 'bg-sf-soft-2 text-sf-label'}`}>{weekChip(row.reason)}</span>
          </div>
          <p className="break-words text-xs text-sf-muted">{row.town ? `${row.town} · ` : ''}{row.reasonText}{row.alsoCount > 0 ? <> · <span>+{row.alsoCount} more</span></> : null}</p>
        </div>
        <button type="button" aria-label={weekButtonLabel(row)} onClick={() => onOpen(row)} className="mt-1 min-h-11 rounded-full border border-sf-line px-3 text-sm font-semibold text-sf-ink sm:mt-0 sm:shrink-0">{weekButtonText(row.button)}</button>
      </li>)}
    </ul> : null}
    {data && data.more > 0 ? <p className="text-xs text-sf-muted">{data.more} more</p> : null}
    {data && data.signalsTotal > 0 ? <button type="button" aria-label="Open all instrument signals" onClick={onOpenSignals} className="min-h-11 text-xs text-sf-ink underline">All signals ({data.signalsTotal})</button> : null}
    </div>
  </section>;
}
