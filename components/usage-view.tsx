'use client';
import { useRef, useState, type ReactNode } from 'react';
import { normalizeUsageSummary, type UsageSummary } from '@/lib/usage-summary-types';

function date(value: string, withTime = false) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const } : {}),
  }).format(new Date(value));
}
function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-left">
    <thead><tr>{headings.map(label => <th key={label}>{label}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table></div>;
}
export function UsageView() {
  const [data, setData] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempted = useRef(false);
  const pending = useRef(false);
  async function load() {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch('/api/usage/summary', { cache: 'no-store' });
      if (!response.ok) throw new Error('Unavailable');
      setData(normalizeUsageSummary(await response.json()));
    } catch { setFailed(true); }
    finally { pending.current = false; setLoading(false); }
  }
  return <details className="min-w-0 max-w-full text-xs text-sf-body" onToggle={event => {
    if (event.currentTarget.open && !attempted.current) {
      attempted.current = true;
      void load();
    }
  }}>
    <summary className="min-h-11 cursor-pointer content-center">Usage, last 14 days</summary>
    {loading ? <p>Loading usage…</p> : failed ? <p>Usage is unavailable. <button type="button" onClick={() => void load()} className="min-h-11 rounded-xl border border-sf-line px-3 font-bold text-sf-brand">Retry</button></p> : data && attempted.current ? <div className="min-w-0 space-y-4">
      <p>Sessions: {data.devices.phone} on phone, {data.devices.desktop} on desktop</p>
      <section><h4 className="font-semibold">Screens by role</h4>
        {data.screens.length ? <Table headings={['Role', 'Screen', 'Opens', 'People']}>{data.screens.map((row, i) => <tr key={i} className="border-t border-sf-line-soft"><td className="py-2">{row.role}</td><td>{row.screen}</td><td>{row.opens}</td><td>{row.people}</td></tr>)}</Table> : <p>None yet.</p>}
      </section>
      <section><h4 className="font-semibold">People</h4>
        {data.people.length ? <Table headings={['Person', 'Sessions', 'Screens', 'Top screens', 'Last seen']}>{data.people.map((row, i) => <tr key={i} className="border-t border-sf-line-soft"><td className="py-2">{row.email.split('@')[0]}</td><td>{row.sessions}</td><td>{row.screenOpens}</td><td>{row.topScreens.join(', ')}</td><td>{date(row.lastSeenAt, true)}</td></tr>)}</Table> : <p>None yet.</p>}
      </section>
      <section><h4 className="font-semibold">Searches that found nothing</h4>
        {data.failedSearches.length ? <ul>{data.failedSearches.map((row, i) => <li key={i} className="break-words border-t border-sf-line-soft py-2">"{row.text}" on {row.screen} · {row.count}×</li>)}</ul> : <p>None yet.</p>}
      </section>
      <section><h4 className="font-semibold">Errors</h4>
        {data.errors.length ? <Table headings={['Screen path', 'Status', 'Times', 'Last']}>{data.errors.map((row, i) => <tr key={i} className="border-t border-sf-line-soft"><td className="py-2">{row.path}</td><td>{row.status === 0 ? 'Network/script' : row.status}</td><td>{row.count}</td><td>{date(row.lastAt, true)}</td></tr>)}</Table> : <p>None yet.</p>}
      </section>
      <section><h4 className="font-semibold">Slow screens</h4>
        {data.slow.length ? <Table headings={['Path', 'Times', 'Median', 'Slowest']}>{data.slow.map((row, i) => <tr key={i} className="border-t border-sf-line-soft"><td className="py-2">{row.path}</td><td>{row.count}</td><td>{(row.medianMs / 1000).toFixed(1)} s</td><td>{(row.maxMs / 1000).toFixed(1)} s</td></tr>)}</Table> : <p>None yet.</p>}
      </section>
      <section><h4 className="font-semibold">Feedback</h4>
        {data.feedback.length ? <ul>{data.feedback.map((row, i) => <li key={i} className="break-words border-t border-sf-line-soft py-2">{date(row.at)} · {row.email.split('@')[0]} · {row.screen}: {row.note}</li>)}</ul> : <p>None yet.</p>}
      </section>
    </div> : null}
  </details>;
}
