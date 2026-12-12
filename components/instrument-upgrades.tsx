'use client';

import { useEffect, useState } from 'react';
import { areaName, canUseInstrumentWatch, dueLabel, nextStepLabel, parseInstrumentWindows, type InstrumentWindowRow, type InstrumentWindows } from '@/lib/instrument-watch';

function nextLine(row: InstrumentWindowRow) {
  if (row.expectedStep === null) return 'Next: Ask when it will be replaced';
  return `Next: ${nextStepLabel(row.expectedStep)}`;
}

/** Today → Upgrades. Renders and fetches nothing unless the role may use the instrument watch. */
export function InstrumentUpgrades({ roleKey, title = 'Upgrades', onOpenLab, onOpenSignals }: { roleKey?: string; title?: string; onOpenLab: (customerId: string) => void; onOpenSignals: () => void }) {
  const allowed = canUseInstrumentWatch(roleKey?.split(','));
  const [data, setData] = useState<InstrumentWindows | null>(null);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch('/api/instrument-watch?view=windows&page=1', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
        if ([401, 403, 404].includes(response.status)) { if (!controller.signal.aborted) setUnavailable(true); return; }
        if (!response.ok) throw new Error('Upgrades could not load');
        const parsed = parseInstrumentWindows(await response.json());
        if (!controller.signal.aborted) { setData(parsed); setFailed(false); }
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }
    void refresh();
    const shown = (event: Event) => { if ((event as CustomEvent<{ surface?: string }>).detail?.surface === 'today') void refresh(); };
    window.addEventListener('stockflow-section-shown', shown);
    return () => { controller.abort(); window.removeEventListener('stockflow-section-shown', shown); };
  }, [allowed, revision]);
  if (!allowed || unavailable) return null;
  const rows = data?.rows.slice(0, 5) ?? [];
  return <section aria-label={title} className="min-w-0 space-y-2 pt-2">
    <h2 className="flex min-h-11 items-center text-[15px] font-semibold text-sf-ink">{title}{data ? ` · ${data.total}` : ''}</h2>
    {failed ? <p className="text-sm text-sf-muted">Upgrades could not load <button type="button" aria-label="Try upgrades again" className="min-h-11 px-2 font-semibold text-sf-ink underline" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>Retry</button></p> : null}
    {!data && !failed ? <p className="text-sm text-sf-muted">Loading upgrades…</p> : null}
    {data && rows.length === 0 ? <p className="text-sm text-sf-muted">No upgrade windows open yet</p> : null}
    {rows.map(row => <button key={row.instrumentId} type="button" className="block min-h-11 w-full min-w-0 rounded-2xl border border-sf-line bg-white p-2 text-left" onClick={() => onOpenLab(row.customerId)}>
      <span className="block truncate text-sm font-semibold leading-5 text-sf-ink">{row.customerName}</span>
      <span className="block truncate text-xs text-sf-muted">{areaName(row.area, data?.labAreas)} · {row.brand}</span>
      <span className="block truncate text-xs text-sf-muted">{dueLabel(row)}</span>
      <span className={`block truncate text-xs ${row.overdue ? 'font-semibold text-sf-danger' : 'text-sf-muted'}`}>{nextLine(row)}</span>
    </button>)}
    {data && data.openSignals > 0 ? <button type="button" className="min-h-11 text-xs text-sf-ink underline" onClick={onOpenSignals}>{data.openSignals} new {data.openSignals === 1 ? 'signal' : 'signals'}</button> : null}
  </section>;
}
