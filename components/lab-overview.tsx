'use client';

import { useEffect, useState } from 'react';
import { formatCustomerDate, parseCustomerSheet, readCustomerMap } from '@/lib/customer-map';
import { areaName, parseInstrumentLab } from '@/lib/instrument-watch';
import { bandLabel } from '@/lib/lab-mix';
import { monthYear, ourReplacementDate, replacementWindowOpen } from '@/lib/lab-overview';

const button = 'min-h-11 rounded-xl border border-sf-line px-3 text-sm font-bold text-sf-body disabled:opacity-50';

function parseSheet(value: unknown) {
  const sheet = parseCustomerSheet(value);
  const rows: unknown = (value as { instruments?: { rows?: unknown } }).instruments?.rows;
  const theirs = Array.isArray(rows) ? rows.filter(row => row?.kind === 'theirs') : [];
  return { ...sheet, instruments: { ...sheet.instruments, theirs: sheet.instruments.theirs.map((item, index) => ({
    ...item, endsOn: typeof theirs[index]?.endsOn === 'string' && monthYear(theirs[index].endsOn) ? theirs[index].endsOn as string : null,
  })) } };
}

function useRead<T extends { customerId: string } | { customer: { id: string } }>(url: string | null, parse: (value: unknown) => T, customerId: string) {
  const [state, setState] = useState<{ data: T | null; error: boolean }>({ data: null, error: false });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    if (url) {
      void readCustomerMap(url, parse, controller.signal).then(data => {
        if (('customerId' in data ? data.customerId : data.customer.id) !== customerId) throw new Error('Unexpected customer');
        if (!controller.signal.aborted) setState({ data, error: false });
      }).catch(() => { if (!controller.signal.aborted) setState({ data: null, error: true }); });
    }
    return () => controller.abort();
  }, [url, parse, revision, customerId]);
  return { ...state, retry: () => { setState({ data: null, error: false }); setRevision(n => n + 1); } };
}

function ReadStatus({ error, label, retry }: { error: boolean; label: string; retry: () => void }) {
  return error ? <div role="alert" className="space-y-2"><p>Could not load {label}.</p><button type="button" className={button} onClick={retry}>Retry</button></div> : <p className="text-sf-muted">Loading…</p>;
}

function WindowChip() {
  return <span className="inline-flex rounded-full bg-sf-warning-soft px-2 py-1 text-xs font-semibold text-sf-warning">Replacement window</span>;
}

export function LabOverview({ customerId, canSeeInstruments, today, onAddSize, onOpenInstruments }: {
  customerId: string; canSeeInstruments: boolean; today: string; onAddSize?: () => void; onOpenInstruments?: () => void;
}) {
  const sheetRead = useRead(`/api/customer-map?customer=${encodeURIComponent(customerId)}`, parseSheet, customerId);
  const register = useRead(canSeeInstruments ? `/api/instrument-watch?view=lab&customerId=${encodeURIComponent(customerId)}` : null, parseInstrumentLab, customerId);
  const sheet = sheetRead.data;
  const profile = sheet?.labProfile, size = sheet?.labSize;
  const totalOnly = sheet?.labProfileTotalOnly ?? (!!size && (!profile || size.reportedOn > profile.reportedOn));
  const active = canSeeInstruments ? register.data?.instruments.filter(item => item.status === 'active') ?? [] : [];
  const diagnosis = sheet?.instruments.theirs.filter(item => !active.some(machine =>
    [machine.brand, machine.model, [machine.brand, machine.model].filter(Boolean).join(' ')].some(name => name?.trim().toLowerCase() === item.name.trim().toLowerCase()))) ?? [];
  const empty = sheet && !sheet.instruments.ours.length && !diagnosis.length && !sheet.instruments.moreCount && !active.length;
  return <section aria-label="Instruments and tests" className="min-w-0 space-y-4 rounded-xl border border-sf-line-soft bg-white p-3 text-sm text-sf-body [overflow-wrap:anywhere]">
    <div className="min-w-0 space-y-2">
      <h3 className="font-bold text-sf-strong">Tests a day</h3>
      {!sheet ? <ReadStatus error={sheetRead.error} label="tests a day" retry={sheetRead.retry} /> : profile && !totalOnly ? <>
        <p>About {profile.totalMin > 0 ? bandLabel(profile.totalMin, profile.totalMax) : '0'} tests/day</p>
        {profile.areas.filter(area => area.status === 'in_house').map(area => <p key={area.area}>{area.name} {bandLabel(area.min!, area.max)}/day</p>)}
        <p className="text-xs text-sf-muted">{profile.basis === 'lab_said' ? 'Lab said' : 'My estimate'} · {formatCustomerDate(profile.reportedOn)}</p>
      </> : size ? <p>About {size.testsPerDay} tests/day</p> : <><p>Not recorded</p>{onAddSize ? <button type="button" className={button} onClick={onAddSize}>Add tests a day</button> : null}</>}
    </div>
    <div className="min-w-0 space-y-2 border-t border-sf-line-soft pt-3">
      <h3 className="font-bold text-sf-strong">Instruments</h3>
      {!sheet ? <ReadStatus error={sheetRead.error} label="instruments" retry={sheetRead.retry} /> : null}
      {sheet?.instruments.ours.map((item, index) => {
        const due = ourReplacementDate(item.placedOn);
        return <div key={`ours-${index}`} className="space-y-1"><p>{['Ours', item.name, item.placedOn ? `since ${monthYear(item.placedOn)}` : null].filter(Boolean).join(' · ')}</p>
          {due ? <p className="text-sf-muted">Replace due {monthYear(due)}</p> : null}{replacementWindowOpen(due, today) ? <WindowChip /> : null}</div>;
      })}
      {canSeeInstruments && !register.data ? <ReadStatus error={register.error} label="instruments" retry={register.retry} /> : null}
      {active.map(item => <div key={item.id} className="space-y-1">
        <p>{['Theirs', [item.brand, item.model].filter(Boolean).join(' '), areaName(item.area, register.data?.labAreas), item.installedYear !== null ? `since ${item.installedApprox ? 'about ' : ''}${item.installedYear}` : null].filter(Boolean).join(' · ')}</p>
        <p className="text-sf-muted">{item.dueSource === 'ask' ? 'Ask when it was installed' : item.dueSource === 'age' ? `Replace due ${monthYear(item.dueOn)} (age)` : item.dueSource === 'contract' ? `Contract ends ${monthYear(item.dueOn)}` : `Planning to buy ${monthYear(item.dueOn)}`}</p>
        {item.windowOpen ? <WindowChip /> : null}
      </div>)}
      {diagnosis.map((item, index) => <div key={`theirs-${index}`}><p>Theirs · {item.name}</p>{item.endsOn ? <p className="text-sf-muted">Contract ends {monthYear(item.endsOn)}</p> : null}</div>)}
      {sheet && sheet.instruments.moreCount > 0 ? <p className="text-sf-muted">+{sheet.instruments.moreCount} more</p> : null}
      {empty && (!canSeeInstruments || register.data) ? <p>None recorded</p> : null}
      {onOpenInstruments ? <button type="button" className={button} onClick={onOpenInstruments}>Add or update machines</button> : null}
    </div>
  </section>;
}
