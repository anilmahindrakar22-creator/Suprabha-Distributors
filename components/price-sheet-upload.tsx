'use client';

import { useEffect, useRef, useState } from 'react';
import type { CatalogItem, CustomerDirectoryEntry } from '@/lib/order-types';
import type { CustomerPriceContract, PricingCommand } from '@/lib/pricing-types';
import { matchPriceSheet, parsePriceSheet, priceSheetTemplate, type MatchedRow, type SheetRow } from '@/lib/price-sheet';

type PreviewRow = MatchedRow & { typed: SheetRow; status: 'idle' | 'sending' | 'saved' | 'failed'; serverError?: string };
type Props = { customers: CustomerDirectoryEntry[]; catalog: CatalogItem[]; ensureMasters: () => Promise<void>; items: CustomerPriceContract[]; send: (command: PricingCommand) => Promise<unknown>; onChanged: () => Promise<void>; onClose: () => void };
const field = 'mt-1 min-h-11 w-full min-w-0 rounded-lg border border-sf-line bg-white px-3 font-normal';
const button = 'min-h-11 rounded-xl border border-sf-line px-4 text-sm font-bold disabled:opacity-50';
const rowKey = (row: MatchedRow) => [row.customerId, row.tallyKey, row.validFrom, row.price].join('|');

export function PriceSheetUpload({ customers, catalog, ensureMasters, items, send, onChanged, onClose }: Props) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<'customer_contract' | 'quotation' | 'scheme' | 'tender' | 'manual_governed'>('customer_contract');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const savedKeys = useRef(new Set<string>());
  const load = useRef(ensureMasters);
  useEffect(() => { void load.current().catch(error => setErrors([error instanceof Error ? error.message : 'Customer and product lists could not load.'])).finally(() => setLoading(false)); }, []);
  function clear() { savedKeys.current.clear(); setText(''); setRows([]); setErrors([]); if (fileInput.current) fileInput.current.value = ''; }
  function check() {
    setMessage(''); setRows([]);
    const parsed = parsePriceSheet(text);
    setErrors(parsed.errors);
    if (parsed.errors.length) return;
    const matched = matchPriceSheet(parsed.rows, customers.map(c => ({ id: c.id, name: c.name })), catalog.map(p => ({ tallyKey: p.tallyKey, item: p.item, active: p.active })), new Date().toISOString().slice(0, 10));
    setRows(matched.map((row, index) => ({ ...row, typed: parsed.rows[index], status: !row.error && savedKeys.current.has(rowKey(row)) ? 'saved' : 'idle' })));
  }
  function template() {
    const url = URL.createObjectURL(new Blob([priceSheetTemplate], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'price-sheet-template.csv';
    document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
  }
  const ready = rows.filter(row => !row.error);
  const remaining = ready.filter(row => row.status !== 'saved');
  async function submit() {
    if (busy || !remaining.length || reason.trim().length < 3) return;
    setBusy(true); setMessage('');
    const results = [...rows];
    try {
      for (let index = 0; index < results.length; index++) {
        const row = results[index];
        if (row.error || row.status === 'saved') continue;
        results[index] = { ...row, status: 'sending', serverError: undefined }; setRows([...results]);
        try {
          const previous = items.find(item => item.customerId === row.customerId && item.tallyKey === row.tallyKey && item.status === 'approved' && item.validFrom < row.validFrom!);
          await send({ action: 'create_price_contract', payload: { customerId: row.customerId!, tallyKey: row.tallyKey!, price: row.price!, validFrom: row.validFrom!, ...(row.validTo ? { validTo: row.validTo } : {}), source, ...(reference.trim() ? { sourceReference: reference.trim() } : {}), reason: reason.trim(), ...(previous ? { supersedesPriceId: previous.id } : {}), idempotencyKey: crypto.randomUUID() } });
          results[index] = { ...row, status: 'saved', serverError: undefined };
          savedKeys.current.add(rowKey(row));
        } catch (error) { results[index] = { ...row, status: 'failed', serverError: error instanceof Error ? error.message : 'Price proposal could not be saved.' }; }
        setRows([...results]);
      }
      const saved = results.filter(row => row.status === 'saved').length;
      if (saved === ready.length) { clear(); setMessage(`All ${ready.length} price proposals saved. Administrator or Management can approve them.`); }
      else setMessage(`${saved} of ${ready.length} saved. Fix or resend the others.`);
      await onChanged();
    } finally { setBusy(false); }
  }
  return <section aria-label="Upload price sheet" className="mt-4 min-w-0 space-y-4 rounded-xl border border-sf-line-soft bg-sf-soft-0 p-4 [overflow-wrap:anywhere]">
    <h3 className="font-extrabold text-sf-strong">Upload price sheet</h3>
    <p className="text-sm text-sf-subtle">One row per customer and product. Columns: Customer, Product, Price, Valid from (optional), Valid to (optional). Save your sheet as CSV.</p>
    <button type="button" className={button} onClick={template}>Download template</button>
    <label className="block text-xs font-bold">Choose CSV file<input ref={fileInput} type="file" accept=".csv,text/csv" disabled={busy} className={field} onChange={async event => {
      const file = event.target.files?.[0]; if (!file) return;
      setRows([]); setMessage(''); setErrors([]);
      if (file.size > 200000) { setText(''); setErrors(['That file is too large. Send it in parts of 100 rows or fewer.']); return; }
      setBusy(true);
      try { setText(await file.text()); } catch { setErrors(['That file could not be read. Choose it again.']); } finally { setBusy(false); }
    }} /></label>
    <label className="block text-xs font-bold">Or paste the sheet text<textarea disabled={busy} value={text} onChange={event => { setText(event.target.value); setRows([]); setMessage(''); setErrors([]); }} className={`${field} min-h-32 py-3`} /></label>
    <button type="button" disabled={!text.trim() || busy || loading} onClick={check} className={button}>Check sheet</button>
    {errors.length ? <div role="alert" className="rounded-lg bg-sf-danger-soft p-3 text-sm text-sf-danger">{errors.map(error => <p key={error}>{error}</p>)}</div> : null}
    <div className="grid gap-3 md:grid-cols-2">
      <label className="text-xs font-bold">Source<select disabled={busy} className={field} value={source} onChange={event => setSource(event.target.value as typeof source)}><option value="customer_contract">Customer contract</option><option value="quotation">Quotation</option><option value="scheme">Scheme</option><option value="tender">Tender</option><option value="manual_governed">Governed manual price</option></select></label>
      <label className="text-xs font-bold">Source reference<input disabled={busy} className={field} maxLength={240} value={reference} onChange={event => setReference(event.target.value)} /></label>
      <label className="text-xs font-bold md:col-span-2">Business reason<input required minLength={3} maxLength={1000} disabled={busy} className={field} value={reason} onChange={event => setReason(event.target.value)} /></label>
    </div>
    {rows.length ? <div className="space-y-3"><p className="text-sm font-bold">{ready.length} {ready.length === 1 ? 'row' : 'rows'} ready, {rows.length - ready.length} {rows.length - ready.length === 1 ? 'needs' : 'need'} fixing.</p>{rows.map(row => <div key={row.line} role="group" aria-label={`Sheet line ${row.line}`} className="rounded-lg border border-sf-line-soft bg-white p-3 text-sm">
      <p className="font-bold">Line {row.line} · {row.customerName || row.typed.customer}</p>
      <p>{row.productName || row.typed.product} · ₹{row.price ?? row.typed.price} · from {row.validFrom || row.typed.validFrom}{row.validTo ? ` to ${row.validTo}` : ''}</p>
      <p role={row.error ? 'alert' : undefined} className={row.error || row.status === 'failed' ? 'text-sf-danger' : 'text-sf-success'}>{row.error ? `Fix: ${row.error}` : row.status === 'sending' ? 'Sending…' : row.status === 'saved' ? 'Saved' : row.status === 'failed' ? 'Not saved' : 'Ready'}</p>
      {row.serverError ? <p role="alert" className="rounded-lg bg-sf-danger-soft p-3 text-sf-danger">{row.serverError}</p> : null}
    </div>)}</div> : null}
    {message ? <output className="block rounded-lg bg-sf-accent-soft p-3 text-sm">{message}</output> : null}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={!remaining.length || busy || reason.trim().length < 3} onClick={() => void submit()} className="min-h-11 rounded-xl bg-sf-success px-5 text-sm font-bold text-white disabled:opacity-50">Send {remaining.length} for approval</button>
      <button type="button" disabled={busy} onClick={() => { clear(); setMessage(''); }} className={button}>Start over</button>
      <button type="button" disabled={busy} onClick={onClose} className={button}>Close</button>
    </div>
  </section>;
}
