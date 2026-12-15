'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  areaName, dueLabel, instrumentSources, instrumentOwnerships, instrumentSteps, nextStepLabel, ownershipLabels,
  parseInstrumentLab, parseInstrumentSignals, parseItemAreas, parseResolvedSignal, parseSavedInstrument, parseSetItemArea, signalReason,
  sourceLabels, stepLabel, type InstrumentArea, type InstrumentLabDetail, type ItemAreaRow, type LabArea, type InstrumentSignal, type InstrumentSignals, type InstrumentSignalRow,
  type InstrumentStep, type ItemAreas, type LabInstrument,
} from '@/lib/instrument-watch';

const inputClass = 'min-h-11 w-full min-w-0 max-w-full rounded-xl border border-sf-line bg-sf-soft-0 px-3 text-sm text-sf-body outline-none focus:border-sf-mint';
const buttonClass = 'min-h-11 rounded-xl border border-sf-line px-3 text-sm font-bold text-sf-body disabled:opacity-50';
const primaryClass = 'min-h-11 rounded-xl bg-sf-ink-hover px-4 text-sm font-bold text-sf-soft disabled:opacity-50';
const alertClass = 'rounded-lg border border-sf-danger-line bg-sf-danger-soft px-3 py-2 text-sm text-sf-danger';
const endpoint = '/api/instrument-watch';
/** Area names come from the labAreas list the server returns with each response. */
const LabAreasContext = createContext<readonly LabArea[]>([]);

class RequestFailure extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function failureOf(response: Response) {
  if (response.status === 409) return new RequestFailure('Changed by someone else. Reload.', 409);
  let message = 'Could not save. Try again.';
  try { const body: unknown = await response.json(); if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' && response.status < 500) message = body.error; } catch { /* keep the generic message */ }
  return new RequestFailure(message, response.status);
}
async function read<T>(query: string, parse: (value: unknown) => T, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${endpoint}?${query}`, { cache: 'no-store', signal });
  if (!response.ok) throw await failureOf(response);
  return parse(await response.json());
}
async function write<T>(body: Record<string, unknown>, parse: (value: unknown) => T): Promise<T> {
  const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw await failureOf(response);
  return parse(await response.json());
}
const messageOf = (error: unknown) => error instanceof RequestFailure ? error.message : 'Could not save. Try again.';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const installedLabel = (row: LabInstrument) => row.installedYear === null ? null : `Installed ${row.installedYear}${row.installedApprox ? ' (about)' : ''}`;

function InstrumentForm({ customerId, instrument, onSaved, onCancel }: {
  customerId: string; instrument?: LabInstrument; onSaved: (instrument: LabInstrument) => void | Promise<void>; onCancel: () => void;
}) {
  const prefix = useId();
  const requestId = useRef(crypto.randomUUID());
  const labAreas = useContext(LabAreasContext);
  const [area, setArea] = useState<InstrumentArea>(instrument?.area ?? labAreas[0]?.code ?? '');
  const [brand, setBrand] = useState(instrument?.brand ?? '');
  const [model, setModel] = useState(instrument?.model ?? '');
  const [ownership, setOwnership] = useState(instrument?.ownership ?? 'unknown');
  const [year, setYear] = useState(instrument?.installedYear?.toString() ?? '');
  const [approx, setApprox] = useState(instrument?.installedApprox ?? false);
  const [contractEnds, setContractEnds] = useState(instrument?.contractEndsOn ?? '');
  const [supplier, setSupplier] = useState(instrument?.supplier ?? '');
  const [source, setSource] = useState(instrument?.source ?? 'seen');
  const [plannedOn, setPlannedOn] = useState(instrument?.plannedOn ?? '');
  const [plannedNote, setPlannedNote] = useState(instrument?.plannedNote ?? '');
  const [status, setStatus] = useState(instrument?.status ?? 'active');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const installedYear = year.trim() === '' ? null : Number(year);
    if (!brand.trim()) { setError('Enter the brand.'); return; }
    if (installedYear !== null && (!Number.isInteger(installedYear) || installedYear < 1990 || installedYear > new Date().getFullYear() + 1)) { setError('Enter a year from 1990 to next year.'); return; }
    setBusy(true); setError('');
    try {
      const saved = await write({
        action: 'save', ...(instrument ? { id: instrument.id, version: instrument.version } : {}), customerId, area, brand: brand.trim(), model: model.trim() || null, ownership,
        installedYear, installedApprox: installedYear === null ? false : approx, contractEndsOn: contractEnds || null, supplier: supplier.trim() || null, source,
        plannedOn: plannedOn || null, plannedNote: plannedNote.trim() || null, status, requestId: requestId.current,
      }, parseSavedInstrument);
      await onSaved(saved);
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  }
  return <form aria-label={instrument ? 'Edit instrument' : 'Add instrument'} onSubmit={event => void submit(event)} className="min-w-0 space-y-3 rounded-xl border border-sf-line-soft bg-white p-3">
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div><label htmlFor={`${prefix}-area`} className="text-xs text-sf-muted">Area</label><select id={`${prefix}-area`} value={area} disabled={busy} onChange={event => setArea(event.target.value as InstrumentArea)} className={inputClass}>{instrument && !labAreas.some(item => item.code === instrument.area) ? <option value={instrument.area}>{instrument.area}</option> : null}{labAreas.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select></div>
      <div><label htmlFor={`${prefix}-brand`} className="text-xs text-sf-muted">Brand</label><input id={`${prefix}-brand`} value={brand} maxLength={80} disabled={busy} onChange={event => setBrand(event.target.value)} className={inputClass} /></div>
      <div><label htmlFor={`${prefix}-model`} className="text-xs text-sf-muted">Model</label><input id={`${prefix}-model`} value={model} maxLength={80} disabled={busy} onChange={event => setModel(event.target.value)} className={inputClass} /></div>
      <div><label htmlFor={`${prefix}-ownership`} className="text-xs text-sf-muted">Ownership</label><select id={`${prefix}-ownership`} value={ownership} disabled={busy} onChange={event => setOwnership(event.target.value as typeof ownership)} className={inputClass}>{instrumentOwnerships.map(value => <option key={value} value={value}>{ownershipLabels[value]}</option>)}</select></div>
      <div><label htmlFor={`${prefix}-year`} className="text-xs text-sf-muted">Installed year</label><input id={`${prefix}-year`} type="number" inputMode="numeric" min={1990} max={new Date().getFullYear() + 1} value={year} disabled={busy} onChange={event => setYear(event.target.value)} className={inputClass} />
        <label className="mt-1 flex min-h-11 items-center gap-2 text-sm text-sf-body"><input type="checkbox" checked={approx} disabled={busy || year.trim() === ''} onChange={event => setApprox(event.target.checked)} />About (not exact)</label></div>
      <div><label htmlFor={`${prefix}-contract`} className="text-xs text-sf-muted">Contract end</label><input id={`${prefix}-contract`} type="date" value={contractEnds} disabled={busy} onChange={event => setContractEnds(event.target.value)} className={inputClass} /></div>
      <div><label htmlFor={`${prefix}-supplier`} className="text-xs text-sf-muted">Supplier</label><input id={`${prefix}-supplier`} value={supplier} maxLength={120} disabled={busy} onChange={event => setSupplier(event.target.value)} className={inputClass} /></div>
      <div><label htmlFor={`${prefix}-source`} className="text-xs text-sf-muted">How do we know</label><select id={`${prefix}-source`} value={source} disabled={busy} onChange={event => setSource(event.target.value as typeof source)} className={inputClass}>{instrumentSources.map(value => <option key={value} value={value}>{sourceLabels[value]}</option>)}</select></div>
      <div><label htmlFor={`${prefix}-planned`} className="text-xs text-sf-muted">Planning to buy (date)</label><input id={`${prefix}-planned`} type="date" value={plannedOn} disabled={busy} onChange={event => setPlannedOn(event.target.value)} className={inputClass} /><p className="mt-1 text-xs text-sf-muted">Optional. Only if the lab told us when. It replaces the age-based date.</p></div>
      <div><label htmlFor={`${prefix}-note`} className="text-xs text-sf-muted">Planning note</label><input id={`${prefix}-note`} value={plannedNote} maxLength={300} disabled={busy} onChange={event => setPlannedNote(event.target.value)} className={inputClass} /></div>
      {instrument ? <div><label htmlFor={`${prefix}-status`} className="text-xs text-sf-muted">Status</label><select id={`${prefix}-status`} value={status} disabled={busy} onChange={event => setStatus(event.target.value as typeof status)} className={inputClass}><option value="active">In use</option><option value="replaced">Replaced</option><option value="removed">Removed</option></select></div> : null}
    </div>
    {error ? <p role="alert" className={alertClass}>{error}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Save instrument'}</button><button type="button" disabled={busy} className={buttonClass} onClick={onCancel}>Cancel</button></div>
  </form>;
}

function useDismissSignal(signal: InstrumentSignal, onDone: () => void | Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function dismiss(note: string) {
    if (busy) return;
    if (note.trim().length < 3) { setError('Give a reason of at least 3 characters.'); return; }
    setBusy(true); setError('');
    try { await write({ action: 'resolve_signal', id: signal.id, version: signal.version, status: 'dismissed', note: note.trim() }, parseResolvedSignal); await onDone(); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  }
  return { busy, error, dismiss };
}

function DismissPanel({ signal, onDone, onCancel }: { signal: InstrumentSignal; onDone: () => void | Promise<void>; onCancel: () => void }) {
  const id = useId();
  const [note, setNote] = useState('');
  const { busy, error, dismiss } = useDismissSignal(signal, onDone);
  async function submit(event: FormEvent) {
    event.preventDefault();
    await dismiss(note);
  }
  return <form aria-label="Dismiss signal" onSubmit={event => void submit(event)} className="space-y-2 rounded-xl border border-sf-line-soft bg-white p-3">
    <label htmlFor={id} className="text-xs text-sf-muted">Reason for dismissing</label>
    <input id={id} value={note} maxLength={300} disabled={busy} onChange={event => setNote(event.target.value)} className={inputClass} />
    {error ? <p role="alert" className={alertClass}>{error}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Dismiss signal'}</button><button type="button" disabled={busy} className={buttonClass} onClick={onCancel}>Cancel</button></div>
  </form>;
}

const NEW_INSTRUMENT = 'new';
function ConvertPanel({ customerId, signal, instruments, onDone, onCancel }: {
  customerId: string; signal: InstrumentSignal; instruments?: LabInstrument[]; onDone: () => void | Promise<void>; onCancel: () => void;
}) {
  const id = useId();
  const labAreas = useContext(LabAreasContext);
  const [loaded, setLoaded] = useState<LabInstrument[] | null>(instruments ?? null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (instruments) return;
    const controller = new AbortController();
    read(`view=lab&customerId=${encodeURIComponent(customerId)}`, parseInstrumentLab, controller.signal).then(lab => setLoaded(lab.instruments), cause => { if (!controller.signal.aborted) setError(messageOf(cause) === 'Could not save. Try again.' ? 'Instruments could not be loaded.' : messageOf(cause)); });
    return () => controller.abort();
  }, [customerId, instruments]);
  const active = (instruments ?? loaded ?? []).filter(item => item.status === 'active');
  async function resolve(instrumentId: string) {
    setBusy(true); setError('');
    try { await write({ action: 'resolve_signal', id: signal.id, version: signal.version, status: 'converted', instrumentId }, parseResolvedSignal); await onDone(); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  }
  if (choice === NEW_INSTRUMENT) return <InstrumentForm customerId={customerId} onCancel={() => setChoice('')} onSaved={async saved => { await resolve(saved.id); }} />;
  return <div aria-label="Convert signal" className="space-y-2 rounded-xl border border-sf-line-soft bg-white p-3">
    <label htmlFor={id} className="text-xs text-sf-muted">Which instrument is this about?</label>
    <select id={id} value={choice} disabled={busy || (!instruments && !loaded)} onChange={event => setChoice(event.target.value)} className={inputClass}>
      <option value="">Choose…</option>{active.map(item => <option key={item.id} value={item.id}>{areaName(item.area, labAreas)} · {item.brand}{item.model ? ` ${item.model}` : ''}</option>)}<option value={NEW_INSTRUMENT}>Add a new instrument</option>
    </select>
    {error ? <p role="alert" className={alertClass}>{error}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !choice} className={primaryClass} onClick={() => void resolve(choice)}>{busy ? 'Saving…' : 'Convert'}</button><button type="button" disabled={busy} className={buttonClass} onClick={onCancel}>Cancel</button></div>
  </div>;
}

function SignalLine({ signal, customerId, label, instruments, onResolved, footer }: {
  signal: InstrumentSignal; customerId: string; label?: string; instruments?: LabInstrument[]; onResolved: () => void | Promise<void>; footer?: ReactNode;
}) {
  const [mode, setMode] = useState<'convert' | 'dismiss' | null>(null);
  const labAreas = useContext(LabAreasContext);
  const done = async () => { setMode(null); await onResolved(); };
  const { busy, error, dismiss } = useDismissSignal(signal, done);
  const [dismissReason, setDismissReason] = useState('');
  return <li className="min-w-0 space-y-2 rounded-xl border border-sf-line-soft bg-white p-3">
    <p className="break-words text-sm text-sf-body">{label ? <span className="font-semibold text-sf-strong">{label} · </span> : null}{signalReason(signal, labAreas)}</p>
    {mode === null ? <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} aria-label={`Convert: ${signalReason(signal, labAreas)}`} onClick={() => setMode('convert')}>Convert</button><select className={buttonClass} aria-label={`Dismiss reason: ${signalReason(signal, labAreas)}`} value={dismissReason} disabled={busy} onChange={event => {
      const reason = event.target.value;
      if (reason === 'other') { setMode('dismiss'); return; }
      setDismissReason(reason);
    }}><option value="">Reason…</option>{['Already known', 'Lab confirmed no change', 'One-off or seasonal', 'Not our product area', 'Data looks wrong'].map(reason => <option key={reason} value={reason}>{reason}</option>)}<option value="other">Other…</option></select><button type="button" className={buttonClass} aria-label={`Dismiss: ${signalReason(signal, labAreas)}`} disabled={!dismissReason || busy} onClick={() => void dismiss(dismissReason).finally(() => setDismissReason(''))}>Dismiss</button></div> : null}
    {mode === null && error ? <p role="alert" className={alertClass}>{error}</p> : null}
    {mode === 'convert' ? <ConvertPanel customerId={customerId} signal={signal} instruments={instruments} onDone={done} onCancel={() => setMode(null)} /> : null}
    {mode === 'dismiss' ? <DismissPanel signal={signal} onDone={done} onCancel={() => setMode(null)} /> : null}
    {footer}
  </li>;
}

function InstrumentCard({ item, busy, onEdit, onStep }: { item: LabInstrument; busy: boolean; onEdit: () => void; onStep: (step: InstrumentStep) => void }) {
  const id = useId();
  const labAreas = useContext(LabAreasContext);
  const inactive = item.status !== 'active';
  const facts = [installedLabel(item), ownershipLabels[item.ownership], item.supplier ? `Supplier ${item.supplier}` : null].filter(Boolean).join(' · ');
  return <li className="min-w-0 space-y-2 rounded-xl border border-sf-line-soft bg-white p-3">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
      <p className="min-w-0 break-words text-sm font-semibold text-sf-strong">{areaName(item.area, labAreas)} · {item.brand}{item.model ? ` ${item.model}` : ''}{inactive ? <span className="font-normal text-sf-muted"> · {item.status === 'replaced' ? 'Replaced' : 'Removed'}</span> : null}</p>
      <button type="button" disabled={busy} className={buttonClass} aria-label={`Edit ${item.brand} ${item.model ?? ''}`.trim()} onClick={onEdit}>Edit</button>
    </div>
    <p className="break-words text-xs text-sf-muted">{facts}</p>
    {!inactive ? <p className={`text-xs ${item.overdue ? 'font-semibold text-sf-danger' : 'text-sf-body'}`}>{dueLabel(item)}{item.expectedStep && item.overdue ? ` · Next: ${nextStepLabel(item.expectedStep)}` : ''}</p> : null}
    {item.plannedNote ? <p className="break-words text-xs text-sf-muted">Plan: {item.plannedNote}</p> : null}
    {!inactive ? <div><label htmlFor={id} className="text-xs text-sf-muted">Next step</label><select id={id} value={item.step} disabled={busy} onChange={event => onStep(event.target.value as InstrumentStep)} className={inputClass}>{instrumentSteps.map(value => <option key={value} value={value}>{stepLabel(value)}</option>)}</select></div> : null}
  </li>;
}

export function InstrumentLab({ customerId, onBack, onClose }: { customerId: string; onBack?: () => void; onClose?: () => void }) {
  const [data, setData] = useState<InstrumentLabDetail | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<LabInstrument | 'new' | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    try { const lab = await read(`view=lab&customerId=${encodeURIComponent(customerId)}`, parseInstrumentLab, signal); if (!signal?.aborted) { setData(lab); setError(''); } }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof RequestFailure && cause.status < 500 ? cause.message : 'Instruments could not be loaded.'); }
  }, [customerId]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  async function setStep(item: LabInstrument, step: InstrumentStep) {
    if (step === item.step || busy) return;
    setBusy(true); setNotice(''); setError('');
    try { await write({ action: 'set_step', id: item.id, version: item.version, step, stepOn: today(), requestId: crypto.randomUUID() }, parseSavedInstrument); setNotice('Step saved.'); await load(); }
    catch (cause) { setError(messageOf(cause)); if (cause instanceof RequestFailure && cause.status === 409) await load(); } finally { setBusy(false); }
  }
  const back = onBack ?? onClose;
  const header = <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
    <h3 className="min-w-0 break-words text-sm font-bold text-sf-strong">Instruments{data ? ` · ${data.customer.name}` : ''}</h3>
    {back ? <button type="button" className={buttonClass} onClick={back}>{onBack ? 'Back' : 'Close'}</button> : null}
  </div>;
  if (!data) return <section aria-label="Instruments" className="min-w-0 space-y-3">{header}{error ? <div role="alert" className={alertClass}><p>{error}</p><button type="button" aria-label="Try instruments again" className={`${buttonClass} mt-2`} onClick={() => { setError(''); void load(); }}>Retry</button></div> : <p className="text-sm text-sf-muted">Loading instruments…</p>}</section>;
  return <LabAreasContext.Provider value={data.labAreas}><section aria-label="Instruments" className="min-w-0 space-y-3 text-sm text-sf-body">
    {header}
    {error ? <p role="alert" className={alertClass}>{error}</p> : null}
    {notice ? <output className="block text-sm text-sf-success">{notice}</output> : null}
    {data.signals.length ? <ul aria-label="Open signals" className="space-y-2">{data.signals.map(signal => <SignalLine key={signal.id} signal={signal} customerId={customerId} instruments={data.instruments} onResolved={async () => { setNotice('Signal updated.'); await load(); }} />)}</ul> : null}
    {data.instruments.length === 0 ? <p className="text-sm text-sf-muted">No instruments recorded for this lab yet.</p> : <ul aria-label="Lab instruments" className="space-y-2">{data.instruments.map(item => editing !== 'new' && editing?.id === item.id
      ? <li key={item.id}><InstrumentForm customerId={customerId} instrument={item} onCancel={() => setEditing(null)} onSaved={async () => { setEditing(null); setNotice('Saved.'); await load(); }} /></li>
      : <InstrumentCard key={item.id} item={item} busy={busy} onEdit={() => { setEditing(item); setNotice(''); }} onStep={step => void setStep(item, step)} />)}</ul>}
    {editing === 'new' ? <InstrumentForm customerId={customerId} onCancel={() => setEditing(null)} onSaved={async () => { setEditing(null); setNotice('Saved.'); await load(); }} />
      : <button type="button" disabled={busy} className={buttonClass} onClick={() => { setEditing('new'); setNotice(''); }}>Add instrument</button>}
  </section></LabAreasContext.Provider>;
}

export function InstrumentSignalsList({ onBack, onOpenLab }: { onBack: () => void; onOpenLab: (customerId: string) => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InstrumentSignals | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async (signal?: AbortSignal) => {
    try { const result = await read(`view=signals&page=${page}`, parseInstrumentSignals, signal); if (!signal?.aborted) { setData(result); setError(''); } }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof RequestFailure && cause.status < 500 ? cause.message : 'Signals could not be loaded.'); }
  }, [page]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  return <LabAreasContext.Provider value={data?.labAreas ?? []}><section aria-label="Instrument signals" className="min-w-0 space-y-3 text-sm text-sf-body">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-sf-strong">New signals{data ? ` · ${data.total}` : ''}</h3><button type="button" className={buttonClass} onClick={onBack}>Back</button></div>
    {error ? <div role="alert" className={alertClass}><p>{error}</p><button type="button" aria-label="Try signals again" className={`${buttonClass} mt-2`} onClick={() => void load()}>Retry</button></div> : null}
    {notice ? <output className="block text-sm text-sf-success">{notice}</output> : null}
    {!data && !error ? <p className="text-sm text-sf-muted">Loading signals…</p> : null}
    {data && data.rows.length === 0 ? <p className="text-sm text-sf-muted">No open signals.</p> : null}
    {data ? <ul aria-label="Signals" className="space-y-2">{data.rows.map((row: InstrumentSignalRow) => <SignalLine key={row.id} signal={row} customerId={row.customerId} label={row.customerName} onResolved={async () => { setNotice('Signal updated.'); await load(); }}
      footer={<button type="button" className="min-h-11 px-1 text-xs text-sf-ink underline" onClick={() => onOpenLab(row.customerId)}>Open {row.customerName} instruments</button>} />)}</ul> : null}
    {data && (page > 1 || page * data.pageSize < data.total) ? <div className="flex flex-wrap gap-2">{page > 1 ? <button type="button" className={buttonClass} onClick={() => setPage(page - 1)}>Previous</button> : null}{page * data.pageSize < data.total ? <button type="button" className={buttonClass} onClick={() => setPage(page + 1)}>Next</button> : null}</div> : null}
  </section></LabAreasContext.Provider>;
}

const areaFilters = { all: 'All', suggested: 'Suggested', none: 'No area' } as const;
const shortDate = (value: string | null) => value ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`)) : null;

/** The one place to edit test types: search, filter, confirm a suggestion or change an area with a short reason. */
export function ItemAreasPanel({ onBack, initialSearch = '' }: { onBack: () => void; initialSearch?: string }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState(initialSearch);
  const [query, setQuery] = useState(initialSearch.trim());
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ItemAreas | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<Record<string, true>>({});
  const [edit, setEdit] = useState<{ key: string; area: string; reason: string; invalid: boolean } | null>(null);
  const prefix = useId();
  useEffect(() => { const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300); return () => clearTimeout(timer); }, [search]);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await read(`view=areas&page=${page}&filter=${encodeURIComponent(filter)}${query ? `&search=${encodeURIComponent(query)}` : ''}`, parseItemAreas, signal);
      if (!signal?.aborted) { setData(result); setError(''); setSavedKeys({}); setEdit(null); }
    } catch (cause) { if (!signal?.aborted) setError(cause instanceof RequestFailure && cause.status < 500 ? cause.message : 'Item areas could not be loaded.'); }
  }, [page, filter, query]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  const labAreas = data?.labAreas ?? [];
  async function save(row: ItemAreaRow, area: string, reason: string) {
    if (saving) return;
    setSaving(row.tallyItemKey); setError('');
    try {
      const result = await write({ action: 'set_item_area', tallyItemKey: row.tallyItemKey, area: area === '' ? null : area, reason }, parseSetItemArea);
      setData(current => current && { ...current, rows: current.rows.map(item => item.tallyItemKey === row.tallyItemKey ? { ...item, area: result.area, source: result.source, changedBy: result.changedBy, changedOn: result.changedOn } : item) });
      setSavedKeys(current => ({ ...current, [row.tallyItemKey]: true })); setEdit(null);
    } catch (cause) { setError(messageOf(cause)); } finally { setSaving(null); }
  }
  const chips: { value: string; label: string }[] = [...Object.entries(areaFilters).map(([value, label]) => ({ value, label })), ...labAreas.map(area => ({ value: area.code, label: area.name }))];
  return <section aria-label="Item areas" className="min-w-0 space-y-3 text-sm text-sf-body">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-sf-strong">Item areas{data ? ` · ${data.total}` : ''}</h3><button type="button" className={buttonClass} onClick={onBack}>Back</button></div>
    <p className="text-xs text-sf-muted">Each item belongs to one test type. This is the one place to change it. Items with no area never create signals.</p>
    <div><label htmlFor={`${prefix}-search`} className="sr-only">Search items</label><input id={`${prefix}-search`} type="search" maxLength={120} placeholder="Search by item or group" value={search} onChange={event => setSearch(event.target.value)} className={inputClass} /></div>
    <div role="group" aria-label="Filter items" className="flex flex-wrap gap-2">{chips.map(chip => <button key={chip.value} type="button" aria-pressed={filter === chip.value} onClick={() => { setFilter(chip.value); setPage(1); }} className={`min-h-9 rounded-full border px-3 text-xs font-bold ${filter === chip.value ? 'border-sf-brand bg-sf-brand text-white' : 'border-sf-line text-sf-muted'}`}>{chip.label}</button>)}</div>
    {error ? <div role="alert" className={alertClass}><p>{error}</p><button type="button" aria-label="Try item areas again" className={`${buttonClass} mt-2`} onClick={() => void load()}>Retry</button></div> : null}
    {!data && !error ? <p className="text-sm text-sf-muted">Loading items…</p> : null}
    {data && data.rows.length === 0 ? <p className="text-sm text-sf-muted">{query || filter !== 'all' ? 'No items match.' : 'No items.'}</p> : null}
    {data ? <ul aria-label="Items" className="space-y-2">{data.rows.map((row, index) => {
      const editing = edit?.key === row.tallyItemKey ? edit : null;
      const shown = editing ? editing.area : row.area ?? '';
      const last = row.changedBy || row.changedOn ? `by ${row.changedBy ?? 'unknown'}${row.changedOn ? `, ${shortDate(row.changedOn)}` : ''}` : null;
      return <li key={row.tallyItemKey} className="min-w-0 space-y-1 rounded-xl border border-sf-line-soft bg-white p-3">
        <div className="flex min-w-0 items-start justify-between gap-2"><label htmlFor={`${prefix}-${index}`} className="block min-w-0 break-words text-sm font-semibold text-sf-strong">{row.name}</label>
          {row.source === 'suggested' ? <span className="shrink-0 rounded-full bg-sf-warning-soft px-2 py-0.5 text-xs font-semibold text-sf-warning">Suggested</span> : row.area !== null ? <span className="shrink-0 rounded-full bg-sf-soft-2 px-2 py-0.5 text-xs font-semibold text-sf-label">Confirmed</span> : null}</div>
        <p className="break-words text-xs text-sf-muted">{row.itemGroup ?? 'No group'}{last ? ` · Last change ${last}` : ''}{savedKeys[row.tallyItemKey] ? ' · Saved' : ''}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select id={`${prefix}-${index}`} value={shown} disabled={saving !== null} onChange={event => { const area = event.target.value; setEdit(area === (row.area ?? '') ? null : { key: row.tallyItemKey, area, reason: '', invalid: false }); }} className={`${inputClass} sm:w-56`}><option value="">No area</option>{labAreas.map(area => <option key={area.code} value={area.code}>{area.name}</option>)}{row.area && !labAreas.some(area => area.code === row.area) ? <option value={row.area}>{row.area}</option> : null}</select>
          {row.source === 'suggested' && row.area && !editing ? <button type="button" disabled={saving !== null} aria-label={`Confirm ${areaName(row.area, labAreas)} for ${row.name}`} onClick={() => void save(row, row.area!, 'Confirmed the suggested area')} className={buttonClass}>Confirm {areaName(row.area, labAreas)}</button> : null}
        </div>
        {editing ? <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input type="text" maxLength={300} aria-label={`Reason for changing ${row.name}`} placeholder="Reason (3 to 300 characters)" aria-invalid={editing.invalid || undefined} value={editing.reason} onChange={event => setEdit({ ...editing, reason: event.target.value, invalid: false })} className={`${inputClass} sm:w-72`} />
          <button type="button" disabled={saving !== null} aria-label={`Save area for ${row.name}`} onClick={() => { const reason = editing.reason.trim(); if (reason.length < 3 || reason.length > 300) setEdit({ ...editing, invalid: true }); else void save(row, editing.area, reason); }} className={primaryClass}>Save</button>
          <button type="button" disabled={saving !== null} aria-label={`Cancel change for ${row.name}`} onClick={() => setEdit(null)} className={buttonClass}>Cancel</button>
          {editing.invalid ? <p role="alert" className="w-full text-xs text-sf-danger">Give a reason of 3 to 300 characters.</p> : null}
        </div> : null}
      </li>;
    })}</ul> : null}
    {data && (page > 1 || page * data.pageSize < data.total) ? <div className="flex flex-wrap gap-2">{page > 1 ? <button type="button" className={buttonClass} onClick={() => setPage(page - 1)}>Previous</button> : null}{page * data.pageSize < data.total ? <button type="button" className={buttonClass} onClick={() => setPage(page + 1)}>Next</button> : null}</div> : null}
  </section>;
}
