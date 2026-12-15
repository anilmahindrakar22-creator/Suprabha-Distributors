'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Microscope } from 'lucide-react';
import { StatusChip } from '@/components/ui/glance';
import { formatCustomerDate, type LabSize } from '@/lib/customer-map';
import { bandLabel, type LabProfile, type LabProfileInput, type LabProfileOptions, type LabSuggestion } from '@/lib/lab-mix';
import { formatPaise, rupeesToPaise } from '@/lib/wallet-format';

type OptionArea = LabProfileOptions['areas'][number];
type AreaCode = OptionArea['code'];
type Count = { exact: number } | { min: number; max: number | null };
type Status = 'in_house' | 'sends_out' | 'not_done';
type Row = { status: Status | null; suggested: boolean; count: Count | null; specials: Record<string, string> };
type Rows = Record<string, Row>;
type Pending = { fingerprint: string; idempotencyKey: string };

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-sf-line px-3 text-xs font-bold text-sf-ink disabled:opacity-50';
const input = 'min-h-11 w-full min-w-0 rounded-xl border border-sf-line bg-sf-soft-0 px-3 text-base';
const chipBase = 'min-h-11 min-w-0 rounded-lg border px-2.5 py-1 text-left text-xs break-words disabled:opacity-50';
const chip = (selected: boolean, dashed = false) => `${chipBase} ${dashed ? 'border-dashed border-sf-brand' : ''} ${selected ? 'border-sf-brand bg-sf-soft font-semibold' : dashed ? '' : 'border-sf-line'}`;
const statusText = { in_house: 'In house', sends_out: 'Sends out', not_done: 'Not done' } as const;

function countLabel(count: Count): string {
  return 'exact' in count ? `${count.exact}/day` : `${bandLabel(count.min, count.max)}/day`;
}
function initialRows(options: LabProfileOptions, profile: LabProfile | null | undefined, suggestions: LabSuggestion[]): Rows {
  return Object.fromEntries(options.areas.map(area => {
    const saved = profile?.areas.find(row => row.area === area.code);
    const suggestion = suggestions.find(row => row.area === area.code);
    if (saved) return [area.code, {
      status: saved.status, suggested: false,
      count: saved.status === 'in_house' ? (saved.exact ? { exact: saved.min! } : { min: saved.min!, max: saved.max }) : null,
      specials: Object.fromEntries(saved.specials.map(special => [special.test, String(special.perMonth)])),
    }];
    return [area.code, { status: suggestion?.buys ? 'in_house' : null, suggested: !!suggestion?.buys, count: null, specials: {} }];
  }));
}
function specialCount(row: Row | undefined): number {
  return row?.status === 'in_house' ? Object.values(row.specials).filter(value => /^\d+$/.test(value.trim()) && Number(value) >= 1).length : 0;
}
function rowSummary(row: Row | undefined): string {
  if (!row?.status) return 'Not asked';
  if (row.suggested) return 'In house (suggested) · tap to confirm';
  if (row.status !== 'in_house') return statusText[row.status];
  const specials = specialCount(row);
  return `In house${row.count ? ` · ${countLabel(row.count)}` : ' · pick a size'}${specials ? ` · ${specials} special` : ''}`;
}

export function buildLabProfilePayload(customerId: string, rows: Rows, areas: OptionArea[], extra: {
  basis: 'lab_said' | 'observed'; spendPaise: number | null | undefined; note: string; panels: LabProfile['panels'] | undefined;
}): { payload: Omit<LabProfileInput, 'customerId'> & { customerId: string }; missing: string[] } {
  const missing: string[] = [];
  const outAreas: LabProfileInput['areas'] = [];
  const specials: LabProfileInput['specials'] = [];
  for (const area of areas) {
    const row = rows[area.code];
    if (!row?.status || row.suggested) continue; // a suggestion is never saved without a tap
    if (row.status !== 'in_house') { outAreas.push({ area: area.code, status: row.status }); continue; }
    if (!row.count) { missing.push(area.name); continue; }
    outAreas.push({ area: area.code, status: 'in_house', ...row.count });
    for (const [test, value] of Object.entries(row.specials)) {
      if (/^\d+$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= 1000000) specials.push({ test, perMonth: Number(value) });
    }
  }
  return { missing, payload: {
    customerId, areas: outAreas, specials, basis: extra.basis,
    ...(extra.panels?.length ? { panels: extra.panels.map(({ panel, status }) => ({ panel, status })) } : {}),
    ...(extra.spendPaise !== undefined ? { statedMonthlySpendPaise: extra.spendPaise } : {}),
    ...(extra.note ? { note: extra.note } : {}),
  } };
}

function CountPicker({ name, bands, value, onChange }: { name: string; bands: OptionArea['bands']; value: Count | null; onChange: (value: Count | null) => void }) {
  const [showExact, setShowExact] = useState(!!value && 'exact' in value);
  const id = useId();
  const exact = !!value && 'exact' in value;
  return <div className="flex min-w-0 flex-wrap gap-1.5">
    {bands.map(band => {
      const selected = !!value && 'min' in value && value.min === band.min && value.max === band.max;
      return <button key={band.min} type="button" aria-pressed={selected} aria-label={`${name}: ${bandLabel(band.min, band.max)} per day`} className={chip(selected)} onClick={() => { setShowExact(false); onChange(selected ? null : band); }}>{bandLabel(band.min, band.max)}</button>;
    })}
    <button type="button" aria-pressed={exact} aria-expanded={showExact} aria-label={`${name}: Exact`} className={chip(exact)} onClick={() => setShowExact(open => !open)}>{value && 'exact' in value ? `${value.exact}/day` : 'Exact…'}</button>
    {showExact ? <div className="w-full min-w-0"><label htmlFor={id} className="block text-xs">Exact tests per day for {name}</label>
      <input id={id} type="number" inputMode="numeric" min={1} max={100000} step={1} className={input} value={exact ? value.exact : ''} onChange={event => {
        const count = Number(event.target.value);
        onChange(event.target.value !== '' && Number.isInteger(count) && count >= 1 && count <= 100000 ? { exact: count } : null);
      }} /></div> : null}
  </div>;
}

export function LabSizeCard({ customerId, labProfile, labSize, totalOnly: totalOnlyOverride, options, suggestions = [], canAddTest, financial, startEditing = false, onSaved, onChanged, onCancel, onOpenInstruments }: {
  customerId: string; labProfile?: LabProfile | null; labSize?: LabSize | null; totalOnly?: boolean; options: LabProfileOptions; suggestions?: LabSuggestion[];
  canAddTest: boolean; financial: boolean; startEditing?: boolean; onSaved: () => void; onChanged?: () => void; onCancel?: () => void; onOpenInstruments?: () => void;
}) {
  const [editing, setEditing] = useState(startEditing);
  const [changed, setChanged] = useState(false);
  const [rows, setRows] = useState<Rows>(() => initialRows(options, labProfile, suggestions));
  const [open, setOpen] = useState<string | null>(null);
  const [specialsOpen, setSpecialsOpen] = useState<string | null>(null);
  const [extraTests, setExtraTests] = useState<Record<string, { code: string; name: string }[]>>({});
  const [newTest, setNewTest] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef<Pending | null>(null);
  const testPending = useRef<Pending | null>(null);
  const flight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const totalOnly = totalOnlyOverride ?? (!!labSize && (!labProfile || labSize.reportedOn > labProfile.reportedOn));
  const inHouse = labProfile?.areas.filter(row => row.status === 'in_house') ?? [];
  const spend = financial && labSize?.statedMonthlySpendPaise != null && labSize.spendReportedOn ? labSize : null;

  function patch(code: string, change: Partial<Row>) { setChanged(true); setRows(previous => ({ ...previous, [code]: { ...previous[code], ...change } })); }
  function setStatus(area: OptionArea, status: Status | null) {
    const row = rows[area.code];
    if (status === 'in_house' && row?.suggested) { patch(area.code, { suggested: false }); return; }
    const next = row?.status === status && !row.suggested ? null : status;
    patch(area.code, { status: next, suggested: false, ...(next === 'in_house' ? {} : { count: null, specials: {} }) });
  }
  function testsFor(area: OptionArea) {
    const known = [...area.tests, ...(extraTests[area.code] ?? [])];
    const saved = labProfile?.areas.find(row => row.area === area.code)?.specials ?? [];
    for (const special of saved) if (!known.some(test => test.code === special.test)) known.push({ code: special.test, name: special.name });
    return known.filter((test, i) => known.findIndex(other => other.code === test.code) === i);
  }

  async function post(body: Record<string, unknown>, ref: { current: Pending | null }): Promise<Record<string, unknown>> {
    const fingerprint = JSON.stringify(body);
    if (ref.current?.fingerprint !== fingerprint) ref.current = { fingerprint, idempotencyKey: crypto.randomUUID() };
    const response = await fetch('/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idempotencyKey: ref.current.idempotencyKey }) });
    if (!response.ok) {
      if (response.status < 500 && response.status !== 408 && response.status !== 429) ref.current = null;
      throw new Error(response.status === 403 ? 'You do not have access to do that.' : 'Could not be confirmed. Retry the same save.');
    }
    const result = await response.json() as Record<string, unknown>;
    if (result.ok !== true) throw new Error('Could not be confirmed. Retry the same save.');
    return result;
  }

  async function addTest(area: OptionArea) {
    const name = newTest.trim();
    if (flight.current) return;
    if (name.length < 2 || name.length > 60) { setError('Test name needs 2 to 60 characters.'); return; }
    flight.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const result = await post({ action: 'add_lab_special_test', area: area.code, name }, testPending);
      testPending.current = null;
      if (!alive.current) return;
      const code = typeof result.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(result.code) ? result.code : null;
      if (code) setExtraTests(previous => ({ ...previous, [area.code]: [...(previous[area.code] ?? []), { code, name }] }));
      setNewTest(''); setNotice(`${name} added.`); onChanged?.();
    } catch (failure) { if (alive.current) setError(failure instanceof Error ? failure.message : 'Test could not be added.'); }
    finally { flight.current = false; if (alive.current) setBusy(false); }
  }

  async function save(form: FormData) {
    if (flight.current) return;
    const text = (name: string) => { const value = form.get(name); return typeof value === 'string' ? value.trim() : ''; };
    const spendText = financial ? text('spend') : '';
    const spendPaise = spendText ? rupeesToPaise(spendText) : undefined;
    const note = text('note');
    if ((spendText && spendPaise === null) || (note && (note.length < 3 || note.length > 500))) { setError('Enter a valid spend, and a note of at least 3 characters if you add one.'); return; }
    const built = buildLabProfilePayload(customerId, rows, options.areas, {
      basis: text('basis') === 'observed' ? 'observed' : 'lab_said', spendPaise: spendPaise ?? undefined, note, panels: labProfile?.panels,
    });
    if (built.missing.length) { setError(`Pick a size for ${built.missing.join(', ')}, or choose another status.`); return; }
    if (!built.payload.areas.some(row => row.status === 'in_house')) { setError('Mark at least one segment as In house.'); return; }
    flight.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await post({ action: 'record_lab_profile', ...built.payload }, pending);
      pending.current = null;
      if (alive.current) { setEditing(false); onSaved(); }
    } catch (failure) { if (alive.current) setError(failure instanceof Error ? failure.message : 'Lab size save could not be confirmed. Retry the same save.'); }
    finally { flight.current = false; if (alive.current) setBusy(false); }
  }

  const summary = <div className="min-w-0 space-y-1">
    {labProfile && !totalOnly ? <p className="text-base">
      About {labProfile.totalMin >= 1 ? `${bandLabel(labProfile.totalMin, labProfile.totalMax)} tests/day` : 'no tests/day recorded'}
      {` · ${inHouse.length} ${inHouse.length === 1 ? 'segment' : 'segments'} in house`}
      {labProfile.specialsPerMonth > 0 ? ` · ${labProfile.specialsPerMonth} special/month` : ''}
      {` · ${labProfile.basis === 'lab_said' ? 'Lab said' : 'My estimate'} · ${formatCustomerDate(labProfile.reportedOn)}`}</p> : null}
    {totalOnly && labSize ? <p className="text-base">About {labSize.testsPerDay} tests/day{labSize.specialTestsPerMonth != null ? ` · ${labSize.specialTestsPerMonth} special/month` : ''} · {labSize.basis === 'lab_said' ? 'Lab said' : 'My estimate'} · {formatCustomerDate(labSize.reportedOn)} · Total only · add segments</p> : null}
    {spend ? <p className="text-sf-muted">Lab said {formatPaise(spend.statedMonthlySpendPaise!)}/month · {formatCustomerDate(spend.spendReportedOn!)}</p> : null}
    {labProfile?.stale ? <StatusChip icon={Microscope} tone="warning">Re-check</StatusChip> : null}
    {labProfile ? <ul className="min-w-0 space-y-0.5 text-sf-muted" aria-label={totalOnly ? 'Earlier segments' : 'Segments'}>
      {totalOnly ? <li className="text-xs">Earlier ({formatCustomerDate(labProfile.reportedOn)})</li> : null}
      {labProfile.areas.map(row => <li key={row.area} className="break-words">{row.name}: {row.status === 'in_house' ? `${row.exact ? `${row.min}` : bandLabel(row.min!, row.max)}/day` : row.status === 'sends_out' ? 'sends out' : 'not done'}
        {row.specials.length ? ` · ${row.specials.map(special => `${special.name} ${special.perMonth}/month`).join(', ')}` : ''}</li>)}
    </ul> : null}
  </div>;

  return <section aria-label="Lab size profile" className="min-w-0 space-y-3 text-sm">
    {error ? <p role="alert" className="text-sf-warm">{error}</p> : null}{notice ? <output className="block text-sf-muted">{notice}</output> : null}
    {labProfile || labSize ? summary : !editing ? <p className="text-sf-muted">Ask: which tests does the lab run, and how many a day?</p> : null}
    {!editing ? <button type="button" className="min-h-11 text-sf-muted underline" disabled={busy} onClick={() => { setRows(initialRows(options, labProfile, suggestions)); setOpen(null); setChanged(false); setEditing(true); }}>{labProfile || labSize ? 'Update lab size' : 'Add lab size'}</button> : <form aria-label="Lab size by segment" className="min-w-0 space-y-3" onChange={() => setChanged(true)} onSubmit={event => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        <p className="text-sf-muted">Ask: which segments does the lab run, and how many tests a day?</p>
        {options.areas.map(area => {
          const row = rows[area.code], suggestion = suggestions.find(item => item.area === area.code), expanded = open === area.code;
          const tests = testsFor(area), inHouseRow = row?.status === 'in_house' && !row.suggested;
          return <div key={area.code} data-area-row className="min-w-0 rounded-xl border border-sf-line-soft">
            <button type="button" aria-expanded={expanded} className="flex min-h-11 w-full min-w-0 flex-wrap items-center justify-between gap-x-3 px-3 py-2 text-left" onClick={() => setOpen(expanded ? null : area.code)}>
              <span className="font-semibold">{area.name}</span><span className="min-w-0 break-words text-xs text-sf-muted">{rowSummary(row)}</span></button>
            {expanded ? <div className="min-w-0 space-y-3 border-t border-sf-line-soft p-3">
              <p className="text-xs text-sf-muted">{suggestion ? suggestion.buys ? `Buys reagents · last ${formatCustomerDate(suggestion.lastBoughtOn!)}` : 'No reagent sales in 90 days' : 'No reagent sales information'}</p>
              <div className="flex min-w-0 flex-wrap gap-1.5">
                <button type="button" aria-pressed={row?.status === 'in_house' && !row.suggested} aria-label={`${area.name}: ${row?.suggested ? 'In house (suggested)' : 'In house'}`} className={chip(row?.status === 'in_house' && !row.suggested, !!row?.suggested)} onClick={() => setStatus(area, 'in_house')}>{row?.suggested ? 'In house (suggested)' : 'In house'}</button>
                {(['sends_out', 'not_done'] as const).map(status => <button key={status} type="button" aria-pressed={row?.status === status} aria-label={`${area.name}: ${statusText[status]}`} className={chip(row?.status === status)} onClick={() => setStatus(area, status)}>{statusText[status]}</button>)}
                <button type="button" aria-pressed={!row?.status} aria-label={`${area.name}: Not asked`} className={chip(!row?.status)} onClick={() => patch(area.code, { status: null, suggested: false, count: null, specials: {} })}>Not asked</button>
              </div>
              {!inHouseRow ? <p className="text-xs text-sf-muted">Tap In house to enter tests a day and special tests.</p> : null}
              {inHouseRow ? <>
                <CountPicker name={area.name} bands={area.bands} value={row.count} onChange={count => patch(area.code, { count })} />
                <div className="min-w-0">
                  <button type="button" aria-expanded={specialsOpen === area.code} className="min-h-11 text-left underline" onClick={() => setSpecialsOpen(specialsOpen === area.code ? null : area.code)}>Special tests ({specialCount(row)})</button>
                  {specialsOpen === area.code ? <div className="min-w-0 space-y-2">
                    {tests.length ? tests.map(test => <label key={test.code} className="block min-w-0 break-words">{test.name} a month
                      <input type="number" inputMode="numeric" min={1} max={1000000} step={1} aria-label={`${test.name} a month`} placeholder="Count a month (optional)" className={input} value={row.specials[test.code] ?? ''} onChange={event => patch(area.code, { specials: { ...row.specials, [test.code]: event.target.value } })} /></label>) : <p className="text-xs text-sf-muted">No special tests listed for this segment.</p>}
                    {canAddTest ? <div className="min-w-0 space-y-1"><label className="block text-xs">Add a test for every lab<input className={input} maxLength={60} value={newTest} onChange={event => setNewTest(event.target.value)} /></label>
                      <button type="button" className={button} disabled={busy || newTest.trim().length < 2} onClick={() => void addTest(area)}>Add a test</button></div> : null}
                  </div> : null}
                </div>
              </> : null}
            </div> : null}
          </div>;
        })}
        {onOpenInstruments ? changed ? <p className="text-sf-muted">Competitor&apos;s machine? Save first, then open Instruments.</p> : <button type="button" className="min-h-11 text-left underline" onClick={onOpenInstruments}>Competitor&apos;s machine? Add it under Instruments</button> : null}
        <fieldset className="min-w-0"><legend>How do you know?</legend><div className="flex flex-wrap gap-4"><label className="flex min-h-11 items-center gap-2"><input type="radio" name="basis" value="lab_said" defaultChecked={!labProfile || labProfile.basis === 'lab_said'} />Lab said</label><label className="flex min-h-11 items-center gap-2"><input type="radio" name="basis" value="observed" defaultChecked={labProfile?.basis === 'observed'} />My estimate</label></div></fieldset>
        {financial ? <label className="block">Lab&apos;s monthly reagent spend (₹)<input name="spend" aria-label="Lab's monthly reagent spend (₹)" className={input} inputMode="decimal" /><span className="text-sf-muted">only if they tell you</span></label> : null}
        <label className="block">Note<textarea name="note" className={input} maxLength={500} /></label>
        <div className="flex flex-wrap gap-2"><button className="min-h-11 rounded-xl bg-sf-brand px-4 text-sm font-bold text-white disabled:opacity-50" disabled={busy}>Save</button>{onCancel ? <button type="button" className={button} disabled={busy} onClick={onCancel}>Cancel</button> : <button type="button" className={button} disabled={busy} onClick={() => setEditing(false)}>Cancel</button>}</div>
      </fieldset>
    </form>}
  </section>;
}
