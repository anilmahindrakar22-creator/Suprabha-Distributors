'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { orderKpiTargets } from '@/lib/order-kpi-targets';
import { TargetIndicator } from './order-kpi-graphics';
import { parseOrderKpiReport, type OrderKpiReport } from '@/lib/order-kpi';

import { OrdersGraphic, DispatchGraphic, PerDayGraphic, HandoffsGraphic, OpenOrdersGraphic, CorrectionsGraphic, ReworkByStepGraphic, OrderFillGraphic, ShortagesGraphic, TallyGraphic, orderCount } from './order-kpi-graphics';

const date = (value: string, dateOnly = false) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
  ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }),
}).format(new Date(value));
const percent = (value: number | null) => value === null ? '—' : `${value}%`;
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0 space-y-2 rounded-lg border border-sf-line p-3"><h2 className="text-sm font-bold">{title}</h2>{children}</section>;
}

export function OrderKpiDashboard() {
  const [data, setData] = useState<OrderKpiReport | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const pending = useRef<Promise<OrderKpiReport> | null>(null);
  async function load() {
    try {
      pending.current ??= fetch('/api/order-kpi', { cache: 'no-store' }).then(async response => {
        if (!response.ok) throw new Error('Unavailable');
        return parseOrderKpiReport(await response.json());
      });
      setData(await pending.current);
    } catch { setError(true); }
    finally { pending.current = null; setLoading(false); }
  }
  useEffect(() => { void Promise.resolve().then(load); }, []);
  function reload() {
    setLoading(true); setError(false); setData(null);
    void load();
  }
  const dispatch = data?.orderToFirstDispatch;
  return <div className="h-full overflow-y-auto p-3 text-xs tabular-nums sm:p-5">
    <div className="mx-auto max-w-4xl space-y-3 break-words">
      <div className="flex items-center justify-between gap-2"><h1 className="text-base font-bold">Order KPIs</h1><button type="button" className="min-h-11 px-3 font-bold" disabled={loading} onClick={reload}>Refresh</button></div>
      {loading ? <output>Loading KPIs…</output> : error ? <div role="alert">KPIs could not be loaded. <button type="button" className="min-h-11 px-3 font-bold" onClick={reload}>Retry</button></div> : data ? <>
        <Section title={data.started ? `Real orders from ${date(data.pilotStart, true)}` : `Starts ${date(data.pilotStart, true)}`}>
          {data.started && data.cohort.orders === 0 ? <p>No real orders yet.</p> : null}
        </Section>
        {data.started && data.cohort.orders > 0 ? <>
          <p className="text-sf-muted">As of {date(data.asOf)} IST</p>
          <Section title="Orders"><OrdersGraphic complete={data.cohort.completeStandardOrders} /><p>{orderCount(data.cohort.orders)} · {data.cohort.cancelled} cancelled</p><p>{data.cohort.completeStandardOrders} of 30 orders with every step recorded</p></Section>
          <Section title="Order to first dispatch">
            {dispatch && dispatch.sample > 0 ? <>
              <DispatchGraphic timing={dispatch} />
              <p>Dispatched the same day: {data.sameDayDispatch.numerator} of {data.sameDayDispatch.denominator} ({percent(data.sameDayDispatch.percent)})</p>
              <TargetIndicator rate={data.sameDayDispatch} target={orderKpiTargets.sameDayDispatch} />
              <p className="text-sf-muted">{orderCount(dispatch.sample)} · {dispatch.missingEvidence} missing evidence</p>
            </> : <p>No dispatched orders yet</p>}
          </Section>
          <Section title="Orders per day"><PerDayGraphic rows={data.perDay} /></Section>
          <Section title="Waiting between steps"><HandoffsGraphic rows={data.handoffs} />{!data.handoffChartEligible ? <p className="text-sf-muted">Early read: based on {data.cohort.completeStandardOrders} of 30 orders with every step recorded</p> : null}</Section>
          <Section title="Open orders by status"><OpenOrdersGraphic rows={data.openOrderAgeing} /></Section>
          <Section title="Corrections"><CorrectionsGraphic data={data.orderRework} />{data.orderRework.denominator ? <><p>{data.orderRework.numerator} of {data.orderRework.denominator} reviewed {data.orderRework.denominator === 1 ? 'order' : 'orders'} had a correction</p><p>{percent(data.orderRework.percent)}</p></> : <p>No orders reviewed yet</p>}<TargetIndicator rate={data.orderRework} target={orderKpiTargets.corrections} reviewed /><p>{data.orderRework.unreviewed} not reviewed</p>{data.orderRework.numerator > 0 ? <ReworkByStepGraphic rows={data.reworkByStep} /> : null}</Section>
          <Section title="Order fill rate"><OrderFillGraphic data={data.orderFill} /><ShortagesGraphic data={data.stockShortage} />{data.stockShortage.denominator ? <><p>{data.stockShortage.numerator} of {data.stockShortage.denominator} {data.stockShortage.denominator === 1 ? 'order' : 'orders'} packed short</p><p>{percent(data.stockShortage.percent)}</p></> : null}<p>{data.stockShortage.packingEvidenceMissing} without packing record</p>{data.balancesWaiting.count > 0 ? <p className="text-xs text-sf-muted">Balances waiting for stock: {data.balancesWaiting.count}{data.balancesWaiting.oldestDays !== null ? ` · oldest ${data.balancesWaiting.oldestDays} days` : ''}</p> : null}</Section>
          <Section title="Tally check"><TallyGraphic data={data.tallyInvoiceVerification} /><p>{data.tallyInvoiceVerification.numerator} of {data.tallyInvoiceVerification.denominator} billed {data.tallyInvoiceVerification.denominator === 1 ? 'order' : 'orders'} verified · {percent(data.tallyInvoiceVerification.percent)}</p><TargetIndicator rate={data.tallyInvoiceVerification} target={orderKpiTargets.tallyVerified} /><p>{data.tallyInvoiceVerification.verifiedWithLineDifferences} verified with line differences</p><p>{data.tallyInvoiceVerification.awaitingInvoiceDetail} awaiting invoice detail</p><p className="text-sf-muted">{data.tallyInvoiceVerification.snapshotFetchedAt ? `Tally data as of ${date(data.tallyInvoiceVerification.snapshotFetchedAt)} IST` : 'no Tally data'}</p></Section>
        </> : null}
      </> : null}
    </div>
  </div>;
}
