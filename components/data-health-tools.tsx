'use client';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { reloadOnStaleChunk } from '../lib/stale-chunk-reload';

const DataChecks = lazy(() => import('./data-checks').then(module => ({ default: module.DataChecks })).catch(reloadOnStaleChunk));
const DataSpeedReport = lazy(() => import('./data-speed-report').then(module => ({ default: module.DataSpeedReport })).catch(reloadOnStaleChunk));
const GoLiveCard = lazy(() => import('./go-live-card').then(module => ({ default: module.GoLiveCard })).catch(reloadOnStaleChunk));
const CustomerLinks = lazy(() => import('./customer-links').then(module => ({ default: module.CustomerLinks })).catch(reloadOnStaleChunk));
const ItemAreasPanel = lazy(() => import('./instrument-watch').then(module => ({ default: module.ItemAreasPanel })).catch(reloadOnStaleChunk));

const summaryClass = 'flex min-h-11 cursor-pointer items-center text-sm font-semibold';

/**
 * Management data tools that used to sit in Accounts. Growth is management only, so no extra role check is needed.
 * Each tool is a collapsible section and fetches its own data. Data checks, Data and speed and Go-live
 * are collapsible themselves; Links and Item areas get a section here.
 */
export function DataHealthTools({ itemAreasRequest }: { itemAreasRequest?: { search: string; nonce: number } } = {}) {
  const [linksOpen, setLinksOpen] = useState(false);
  const [areasOpen, setAreasOpen] = useState(!!itemAreasRequest);
  const handled = useRef(itemAreasRequest?.nonce);
  // oxlint-disable-next-line react/react-compiler -- A new request from Economics opens Item areas once.
  useEffect(() => { if (itemAreasRequest && handled.current !== itemAreasRequest.nonce) { handled.current = itemAreasRequest.nonce; setAreasOpen(true); } }, [itemAreasRequest]);
  const links = useRef<HTMLDetailsElement>(null);
  return <div className="mt-3 min-w-0 space-y-3 border-t border-sf-line-soft pt-3">
    <Suspense fallback={null}><DataChecks onOpenLinks={() => { setLinksOpen(true); setTimeout(() => links.current?.scrollIntoView?.({ block: 'start' }), 0); }} /></Suspense>
    <Suspense fallback={null}><DataSpeedReport /></Suspense>
    <Suspense fallback={null}><GoLiveCard /></Suspense>
    <details ref={links} open={linksOpen} onToggle={event => setLinksOpen(event.currentTarget.open)} className="min-w-0 rounded-xl border border-sf-line-soft bg-white p-3">
      <summary className={summaryClass}>Link to Tally</summary>
      {linksOpen ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading customer links…</p>}><CustomerLinks onBack={() => setLinksOpen(false)} /></Suspense> : null}
    </details>
    <details open={areasOpen} onToggle={event => setAreasOpen(event.currentTarget.open)} className="min-w-0 rounded-xl border border-sf-line-soft bg-white p-3">
      <summary className={summaryClass}>Item areas</summary>
      {areasOpen ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading item areas…</p>}><ItemAreasPanel key={itemAreasRequest?.nonce ?? 0} initialSearch={itemAreasRequest?.search ?? ''} onBack={() => setAreasOpen(false)} /></Suspense> : null}
    </details>
  </div>;
}
