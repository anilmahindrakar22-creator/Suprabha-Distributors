'use client';

import { useEffect, useState } from 'react';
import { formatCustomerDate, parseCustomerSheet, readCustomerMap } from '@/lib/customer-map';
import { parseInstrumentLab } from '@/lib/instrument-watch';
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
  return error ? <div role="alert" className="space-y-1"><p>Could not load {label}.</p><button type="button" className={button} onClick={retry}>Retry</button></div> : <p className="text-sf-muted">Loading…</p>;
}

export function LabOverview({ customerId, canSeeInstruments, today }: {
  customerId: string; canSeeInstruments: boolean; today: string;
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
  const machines = [
    ...(sheet?.instruments.ours ?? []).map((item, index) => {
      const due = ourReplacementDate(item.placedOn), windowOpen = replacementWindowOpen(due, today);
      return { key: `ours-${index}`, name: item.name, owner: 'Ours', windowOpen,
        date: due ? `${windowOpen ? 'Replace soon' : 'Due'} ${monthYear(due)}` : null };
    }),
    ...active.map(item => {
      const date = monthYear(item.dueOn);
      const label = item.windowOpen ? 'Replace soon' : item.dueSource === 'age' ? 'Due' : item.dueSource === 'contract' ? 'Contract ends' : item.dueSource === 'planned' ? 'Buying' : null;
      return { key: item.id, name: [item.brand, item.model].filter(Boolean).join(' '), owner: 'Theirs', windowOpen: item.windowOpen,
        date: item.dueSource !== 'ask' && label && date ? `${label} ${date}` : null };
    }),
    ...diagnosis.map((item, index) => ({ key: `theirs-${index}`, name: item.name, owner: 'Theirs', windowOpen: false,
      date: item.endsOn ? `Contract ends ${monthYear(item.endsOn)}` : null })),
  ].sort((a, b) => Number(b.windowOpen) - Number(a.windowOpen));
  const moreCount = Math.max(0, machines.length - 3) + (sheet?.instruments.moreCount ?? 0);
  return <section aria-label="Instruments and tests" className="min-w-0 space-y-1 rounded-xl border border-sf-line-soft bg-white p-3 text-sm text-sf-body [overflow-wrap:anywhere]">
    {!sheet ? <ReadStatus error={sheetRead.error} label="tests a day" retry={sheetRead.retry} /> : <p>Tests a day: {profile && !totalOnly
      ? <>About {profile.totalMin > 0 ? bandLabel(profile.totalMin, profile.totalMax) : '0'} · {profile.basis === 'lab_said' ? 'Lab said' : 'My estimate'} {formatCustomerDate(profile.reportedOn)}</>
      : size ? `About ${size.testsPerDay}` : 'Not recorded'}</p>}
    {!sheet ? <ReadStatus error={sheetRead.error} label="instruments" retry={sheetRead.retry} /> : null}
    {canSeeInstruments && !register.data ? <ReadStatus error={register.error} label="instruments" retry={register.retry} /> : null}
    {machines.slice(0, 3).map(item => <p key={item.key}>{item.name} · {item.owner}{item.date ? <> · <span className={item.windowOpen ? 'text-sf-warning' : 'text-sf-muted'}>{item.date}</span></> : null}</p>)}
    {moreCount > 0 ? <p className="text-sf-muted">+{moreCount} more{canSeeInstruments ? ' in Instruments' : ''}</p> : null}
    {empty && (!canSeeInstruments || register.data) ? <p>Machines: None recorded</p> : null}
  </section>;
}
