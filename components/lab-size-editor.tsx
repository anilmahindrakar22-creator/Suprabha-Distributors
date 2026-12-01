'use client';

import { useEffect, useRef, useState } from 'react';
import { formatCustomerDate, type CustomerSheetData } from '@/lib/customer-map';
import { formatPaise, rupeesToPaise } from '@/lib/wallet-format';

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-sf-line px-3 text-xs font-bold text-sf-ink disabled:opacity-50';
const input = 'min-h-11 w-full rounded-xl border border-sf-line bg-sf-soft-0 px-3 text-base';

export function LabSizeEditor({ customerId, labSize, financial, startEditing = false, onSaved, onCancel }: {
  customerId: string; labSize: CustomerSheetData['labSize']; financial: boolean; startEditing?: boolean; onSaved: () => void; onCancel?: () => void;
}) {
  const [editingLab, setEditingLab] = useState(startEditing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const labPending = useRef<{ fingerprint: string; idempotencyKey: string } | null>(null);
  const flight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return <>
    {error ? <p role="alert" className="text-sf-warm">{error}</p> : null}
    {labSize ? <><p className="text-base">About {labSize.testsPerDay} tests/day{labSize.specialTestsPerMonth != null ? ` · ${labSize.specialTestsPerMonth} special/month` : ''} · {labSize.basis === 'lab_said' ? 'Lab said' : 'My estimate'} · {formatCustomerDate(labSize.reportedOn)}</p>{financial && labSize.statedMonthlySpendPaise != null ? <p className="text-sf-muted">Lab said {formatPaise(labSize.statedMonthlySpendPaise)}/month · {formatCustomerDate(labSize.spendReportedOn!)}</p> : null}</> : null}
    {!editingLab ? <button className="min-h-11 text-sf-muted underline" disabled={busy} onClick={() => setEditingLab(true)}>{labSize ? 'Update lab size' : 'Add lab size'}</button> : <>
      <p className="text-sf-muted">Ask: how many tests a day? What do you spend on reagents a month?</p>
      <form aria-label="Lab size" className="min-w-0 space-y-2" onSubmit={async event => {
        event.preventDefault(); if (flight.current) return;
        const form = new FormData(event.currentTarget);
        const fieldText = (name: string) => { const value = form.get(name); return typeof value === 'string' ? value : ''; };
        const spendText = fieldText('spend').trim();
        const spend = spendText ? rupeesToPaise(spendText) : null;
        const tests = Number(form.get('testsPerDay'));
        const specialText = fieldText('specialTestsPerMonth').trim();
        const specialTests = specialText ? Number(specialText) : null;
        const note = fieldText('note').trim();
        if (!Number.isInteger(tests) || tests < 1 || tests > 100000 || (specialText && (!Number.isInteger(specialTests) || specialTests! < 1 || specialTests! > 1000000)) || (spendText && spend === null) || (note && note.length < 3)) { setError('Enter valid tests, special tests, spend and a note of at least 3 characters, if provided.'); return; }
        const body = { action: 'record_lab_size', customerId, testsPerDay: tests, ...(specialTests != null ? { specialTestsPerMonth: specialTests } : {}), basis: fieldText('basis'), statedMonthlySpendPaise: spend, note: note || null };
        const fingerprint = JSON.stringify(body);
        if (labPending.current?.fingerprint !== fingerprint) labPending.current = { fingerprint, idempotencyKey: crypto.randomUUID() };
        flight.current = true; setBusy(true); setError('');
        try {
          const response = await fetch('/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idempotencyKey: labPending.current.idempotencyKey }) });
          if (!response.ok) { if (response.status < 500 && response.status !== 408 && response.status !== 429) labPending.current = null; throw new Error('Lab size save could not be confirmed. Retry the same save.'); }
          const result = await response.json() as { ok?: boolean; reportId?: string };
          if (result.ok !== true || !result.reportId) throw new Error('Lab size save could not be confirmed. Retry the same save.');
          labPending.current = null; if (alive.current) { setEditingLab(false); onSaved(); }
        } catch (failure) { if (alive.current) setError(failure instanceof Error ? failure.message : 'Lab size save could not be confirmed. Retry the same save.'); }
        finally { flight.current = false; if (alive.current) setBusy(false); }
      }}>
        <fieldset disabled={busy} className="min-w-0 space-y-2">
          <label className="block">Tests per day<input name="testsPerDay" className={`${input} min-w-0`} required type="number" min="1" max="100000" step="1" inputMode="numeric" defaultValue={labSize?.testsPerDay} /></label>
          <label className="block">Special tests a month (approx)<input name="specialTestsPerMonth" className={`${input} min-w-0`} type="number" min="1" max="1000000" step="1" inputMode="numeric" defaultValue={labSize?.specialTestsPerMonth ?? ''} /></label>
          <p className="text-sm text-sf-muted">hormones, serology panels, culture</p>
          <fieldset><legend>How do you know?</legend><div className="flex flex-wrap gap-4"><label className="flex min-h-11 items-center gap-2"><input type="radio" name="basis" value="lab_said" defaultChecked={!labSize || labSize.basis === 'lab_said'} />Lab said</label><label className="flex min-h-11 items-center gap-2"><input type="radio" name="basis" value="observed" defaultChecked={labSize?.basis === 'observed'} />My estimate</label></div></fieldset>
          <label className="block">Lab&apos;s monthly reagent spend (₹)<input name="spend" aria-label="Lab's monthly reagent spend (₹)" className={`${input} min-w-0`} inputMode="decimal" /><span className="text-sf-muted">only if they tell you</span></label>
          <label className="block">Note<textarea name="note" className={`${input} min-w-0`} maxLength={500} /></label>
          <div className="flex flex-wrap gap-2"><button className="min-h-11 rounded-xl bg-sf-brand px-4 text-sm font-bold text-white disabled:opacity-50" disabled={busy}>Save</button>{onCancel ? <button type="button" className={button} disabled={busy} onClick={onCancel}>Cancel</button> : null}</div>
        </fieldset>
      </form>
    </>}
  </>;
}
