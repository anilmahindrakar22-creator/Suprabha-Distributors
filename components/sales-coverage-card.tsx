'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchSalesCoverage, formatPaise, type SalesCoverage } from '@/lib/sales-coverage';
import { hasAnyStockFlowRole } from '@/lib/user-types';

const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'Asia/Kolkata' });
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
function timestamp(value: string) {
  const date = new Date(value);
  const day = `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'Asia/Kolkata' }).format(date)} ${shortMonth.format(date)}`;
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).format(date).toLowerCase();
  return `${day}, ${time}`;
}
function windowLabel(window: SalesCoverage['window']) {
  const from = new Date(`${window.from}T00:00:00Z`);
  const to = new Date(`${window.to}T00:00:00Z`);
  return `${from.getUTCFullYear() === to.getUTCFullYear() ? shortMonth.format(from) : monthYear.format(from)}–${monthYear.format(to)}`;
}

type CoverageStatusProps = { refreshVersion?: number; onPendingChange?: (pending: boolean, hasPendingSince: boolean) => void };
type CompactDisclosureProps = { extra?: ReactNode; onOpen?: () => void };
export function SalesCoverageCard({ roles, compact = false, ...status }: { roles: unknown; compact?: boolean } & CoverageStatusProps & CompactDisclosureProps) {
  return hasAnyStockFlowRole(roles, ['administrator', 'management', 'accounts']) ? <LoadedSalesCoverageCard compact={compact} {...status} /> : null;
}

function LoadedSalesCoverageCard({ compact, refreshVersion, onPendingChange, extra, onOpen }: { compact: boolean } & CoverageStatusProps & CompactDisclosureProps) {
  const [opened, setOpened] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pendingStatus = useRef(false);
  const [state, setState] = useState<{ loading: boolean; coverage: SalesCoverage | null; error: boolean }>({ loading: true, coverage: null, error: false });
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = pendingStatus.current;
    async function read() {
      try {
        const coverage = await fetchSalesCoverage(controller.signal);
        if (controller.signal.aborted) return;
        const rebuild = coverage.rebuild as typeof coverage.rebuild & { pendingSince?: string | null };
        pending = Boolean(rebuild.pendingSince && rebuild.state !== 'paused');
        pendingStatus.current = pending;
        setState({ loading: false, coverage, error: false });
        onPendingChange?.(pending, Boolean(rebuild.pendingSince));
      } catch {
        if (controller.signal.aborted) return;
        setState(previous => ({ ...previous, loading: false, error: true }));
      }
      if (pending) timer = setTimeout(() => void read(), 20_000);
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [attempt, refreshVersion, onPendingChange]);
  function refresh() {
    setState({ loading: true, coverage: null, error: false });
    setAttempt(value => value + 1);
  }
  if (compact) {
    const coverage = state.coverage;
    const warning = state.error || (coverage && (!coverage.complete || coverage.rebuild.state === 'paused' || coverage.months.some(row => row.state !== 'matches')));
    const label = state.loading ? 'Loading sales coverage…' : !coverage ? 'Sales coverage unavailable' : coverage.rebuild.state === 'paused' ? 'Paused economics' : !coverage.complete ? 'Incomplete sales coverage' : coverage.months.some(row => row.state !== 'matches') ? 'Mismatch with Tally' : `Sales match Tally ${windowLabel(coverage.window)}`;
    return <section aria-label="Sales coverage" className={`relative min-w-0 text-xs ${warning ? 'text-sf-warning max-lg:rounded-lg max-lg:border max-lg:border-sf-warning-line max-lg:bg-sf-warning-soft max-lg:px-2 max-lg:py-1 max-sm:w-full' : 'text-sf-muted'}`}>
      <details onToggle={event => {
        const open = event.currentTarget.open;
        setOpened(open);
        if (open) onOpen?.();
      }}><summary title={label} className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">{label}</summary>
      <div className="fixed inset-x-3 top-24 z-20 max-h-[70dvh] overflow-y-auto border border-sf-line bg-white p-3 shadow-sm [overflow-wrap:anywhere] lg:absolute lg:inset-x-auto lg:right-0 lg:top-full lg:w-[330px]">
        <button type="button" aria-label="Refresh sales coverage" disabled={state.loading} onClick={refresh} className="min-h-11 border border-sf-line px-3 lg:min-h-8">{state.error ? 'Retry' : 'Refresh'}</button>
        {coverage ? <SalesCoverageContents coverage={coverage} showPause={false} /> : <output>{label}</output>}
        {opened ? extra : null}
      </div>
    </details>
      {coverage && !coverage.complete ? <p>{windowLabel(coverage.window)} · incomplete · {coverage.blockingCount} blocking {coverage.blockingCount === 1 ? 'item' : 'items'}</p> : null}
      {coverage && label !== 'Mismatch with Tally' && coverage.months.some(row => row.state !== 'matches') ? <p>Mismatch with Tally</p> : null}
      {coverage?.rebuild.state === 'paused' ? <output title={coverage.rebuild.reason ?? undefined} className="block text-sf-warning">Economics results paused since {timestamp(coverage.rebuild.since!)}. Figures shown are from before the pause.</output> : null}
    </section>;
  }
  return <section aria-label="Sales coverage" className="min-w-0 rounded-xl border border-sf-line-soft bg-white p-4 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-extrabold">Sales coverage</h2>
      <button type="button" aria-label="Refresh sales coverage" disabled={state.loading} onClick={refresh} className="min-h-9 rounded-lg border border-sf-line px-3 text-xs font-bold text-sf-body disabled:opacity-50">Refresh</button>
    </div>
    {state.loading ? <output className="mt-2 block text-sf-muted">Loading sales coverage…</output> : state.error ? <div className="mt-2 text-sf-muted">Sales coverage unavailable <button type="button" onClick={refresh} className="min-h-9 rounded-lg border border-sf-line px-3 font-bold">Retry</button></div> : state.coverage ? <SalesCoverageContents coverage={state.coverage} /> : null}
  </section>;
}

export function SalesCoverageContents({ coverage, showPause = true }: { coverage: SalesCoverage; showPause?: boolean }) {
  const neverCovered = !coverage.complete && coverage.coveredFrom === null && coverage.coveredTo === null && coverage.importedAt === null;
  return <div className="mt-2 space-y-3">
    <p className="text-sf-muted">{neverCovered ? 'No complete sales window yet' : coverage.complete ? `${windowLabel(coverage.window)} · complete · as of ${timestamp(coverage.importedAt!)}` : `${windowLabel(coverage.window)} · incomplete · ${coverage.blockingCount} blocking ${coverage.blockingCount === 1 ? 'item' : 'items'}`}</p>
    {!coverage.complete ? <details className="rounded-lg border border-sf-line-soft p-3">
      <summary className="cursor-pointer font-semibold">Blocking items ({coverage.blockingCount})</summary>
      <ul className="mt-2 space-y-2">{coverage.blockingItems.slice(0, 20).map((item, index) => <li key={`${item.sourceId}:${index}`}>{item.reason} · {timestamp(item.recordedAt)} · {item.sourceId}</li>)}</ul>
    </details> : null}
    {showPause && coverage.rebuild.state === 'paused' ? <output title={coverage.rebuild.reason ?? undefined} className="block text-sf-warning">Economics results paused since {timestamp(coverage.rebuild.since!)}. Figures shown are from before the pause.</output> : null}
    <dl className="space-y-3">{coverage.months.map(row => <div key={row.month} className="min-w-0 sm:flex sm:gap-4">
      <dt className="font-semibold sm:w-20 sm:shrink-0">{monthYear.format(new Date(`${row.month}-01T00:00:00Z`))}</dt>
      <dd className={row.state === 'matches' ? 'text-sf-success' : row.state === 'differs' ? 'text-sf-warning' : 'text-sf-muted'}>
        App {formatPaise(row.appNetPaise)} · {row.tallyNetPaise === null ? 'no Tally control' : <>Tally {formatPaise(row.tallyNetPaise)} · {row.state === 'matches' ? 'matches' : `differs by ${row.differencePaise! < 0 ? '−' : '+'}${formatPaise(Math.abs(row.differencePaise!))}`}</>}
      </dd>
    </div>)}</dl>
  </div>;
}
