'use client';

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import Link from 'next/link';
import { EconomicDocumentExclusions } from '@/components/economic-document-exclusions';
import { buildLeakageClassification } from '@/lib/leakage-classification';
import { Activity, AlertTriangle, CheckCircle2, CircleDollarSign, CircleAlert, CircleCheck, Info, TriangleAlert, RefreshCw, ShieldAlert } from 'lucide-react';
import type { EconomicAction, EconomicException, EconomicTarget, EconomicsWorkspaceData as BaseEconomicsWorkspaceData, LeakageCase } from '@/lib/instrument-economics-types';
import { mergeDetail } from '@/lib/instrument-economics-detail-merge';
import { buildAllocationShares, buildPurchaseAllocations, costVerificationSaleLines, purchaseMatchKind } from '@/lib/instrument-economics-forms';
import { CostReviewContext, useCostReview, useLineRefs } from './instrument-economics-evidence-forms';
import { clearEconomicRecoveryReference, readEconomicRecoveryReference, writeEconomicRecoveryReference, type EconomicRecoveryReference } from '@/lib/instrument-economics-recovery';
import { EconomicLinePicker } from './economic-line-picker';
import { EconomicProductPicker, useEconomicProducts, useProductOptions } from './economic-product-picker';
import type { EconomicProduct } from '@/lib/instrument-economics-products';
import { normalizeEconomicLinePage, type EconomicLineFilter, type SourceLine } from '@/lib/instrument-economics-lines';
import { normalizeEconomicExceptions } from '@/lib/instrument-economics-exceptions';
import { capitalBeyondManagementReview, capitalPreviewPaise, MappingOptions, HistoricalInstrumentFields, AcquisitionReviewFields, EconomicMappingIdentityFields, EconomicAllocationRows, InstrumentAcquisitionFields, InstrumentBillingFields, ItemGroupMappingFields, PurchaseCostVerificationFields } from '@/components/instrument-economics-evidence-forms';
import { filterEconomicTargets, InstrumentEconomicsPortfolioFilters, type InstrumentEconomicsPortfolioFilterValues as EconomicPortfolioFilters } from '@/components/instrument-economics-portfolio-filters';
import { readJsonBody } from '@/lib/http-json';
import { SalesCoverageCard } from '@/components/sales-coverage-card';
import { InstrumentAdd, type InstrumentAddCommand } from '@/components/instrument-add';
import { niceTicks } from '@/lib/chart-ticks';
import { economicsTotals, instrumentRecovery, labTotals } from '@/lib/economics-lab-totals';
import { hiddenItemsNote, recoverySurplusPaise, splitItemsByClass, type ItemClass } from '@/lib/instrument-economics';
import { monthlyGpBars, instrumentPayback, unconfirmedSurplus as surplusNeedsConfirmation } from '@/lib/instrument-economics-payback';
import { EconomicsLabTotal } from '@/components/economics-lab-total';

type EconomicsWorkspaceData = BaseEconomicsWorkspaceData & { canAdministrator?: boolean };

/** Turns known database refusals into plain words; other messages pass through unchanged. */
export function friendlyEconomicError(message: string | undefined) {
  if (message && /stockflow_economic_group_mapping_identity/.test(message)) return 'This item group is already included for this instrument from that date. Nothing was changed; check the instrument\'s reagent list instead.';
  if (message && /stockflow_economic_mapping_identity|duplicate key value/.test(message)) return 'This is already recorded. Nothing was changed; refresh to see it.';
  return message;
}
export function economicCommandNotice(body: { autoApproved?: { paybackMonths?: number | string; attractiveMonths?: number } }): string {
  const payback = Number(body.autoApproved?.paybackMonths);
  return body.autoApproved && Number.isFinite(payback)
    ? `Saved. Approved automatically: payback ${payback.toFixed(1)} months (within ${body.autoApproved.attractiveMonths}).`
    : 'Saved. Workspace refreshed with the latest records.';
}

function startLoadMeasurement() {
  try {
    for (const name of ['sf-economics-fetch-start', 'sf-economics-parsed', 'sf-economics-rendered']) performance.clearMarks(name);
    performance.clearMeasures('sf-economics-load');
    return performance.now();
  } catch { return null; } // Optional measurement must not block the workspace.
}

type Health = EconomicTarget['health'];
const healthStyle: Record<Health, string> = {
  healthy: 'border-sf-success-line bg-sf-success-soft text-sf-success', watch: 'border-sf-warning-line bg-sf-warning-soft text-sf-warning',
  critical: 'border-sf-danger-line bg-sf-danger-soft text-sf-danger', data_incomplete: 'border-sf-line bg-sf-soft-2 text-sf-body',
  inactive: 'border-sf-line bg-sf-soft-2 text-sf-muted', proposed: 'border-sf-line bg-sf-info-soft text-sf-info',
};
const healthLabel: Record<Health, string> = { healthy: 'Healthy', watch: 'Watch', critical: 'Critical', data_incomplete: 'Data incomplete', inactive: 'Inactive', proposed: 'Proposed' };
const money = (paise: string | null | undefined) => {
  if (paise == null || !/^-?\d+$/.test(paise)) return 'Unavailable';
  const value = BigInt(paise); const sign = value < BigInt(0) ? '−' : ''; const abs = value < BigInt(0) ? -value : value;
  const whole = abs / BigInt(100); const fraction = String(abs % BigInt(100)).padStart(2, '0');
  return `${sign}₹${whole.toLocaleString('en-IN')}.${fraction}`;
};
const compactMoney = (paise: string | null | undefined) => money(paise).replace(/\.00$/, '');
const economicTimestampFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
function economicTimestamp(value: string | null | undefined): string {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : economicTimestampFormat.format(date);
}
function rupeesToPaise(value: string): string {
  const normalized = value.trim();
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(normalized)) throw new Error('Enter an amount with up to two decimal places.');
  const negative = normalized.startsWith('-'); const clean = negative ? normalized.slice(1) : normalized;
  const [whole, fraction = ''] = clean.split('.'); const paise = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  return `${negative && paise !== BigInt(0) ? '-' : ''}${paise}`;
}
function forecastLabel(target: EconomicTarget): string {
  if (target.approval === 'proposed') return 'Pending approval';
  if (target.capitalEvidenceCurrent === false || target.instrumentBillingCurrent === false) return 'Evidence review required';
  if (/^0+$/.test(target.capitalPaise)) return 'Not applicable';
  if (/^0+$/.test(target.outstandingPaise) && target.approval === 'approved' && target.missingCostLines === 0 && target.health !== 'data_incomplete') return !target.pooledIn && recoverySurplusPaise(target.capitalPaise, target.recoveryPaise) ? `Recovered in full · ${money(recoverySurplusPaise(target.capitalPaise, target.recoveryPaise)!)} surplus` : 'Recorded recovery complete';
  return target.forecastMonths == null ? 'Unavailable' : `${target.forecastMonths} months`;
}
export function EconomicHealthBadge({ health }: { health: Health }) {
  const Icon = health === 'healthy' ? CheckCircle2 : health === 'critical' ? AlertTriangle : health === 'proposed' ? ShieldAlert : Activity;
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold ${healthStyle[health]}`}><Icon size={14} aria-hidden="true" />{healthLabel[health]}</span>;
}

function reagentAmount(target: EconomicTarget, amount: string | null | undefined) {
  return target.approval === 'proposed' ? 'Pending approval' : money(amount);
}

const displayDateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function displayDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : displayDateFormat.format(date);
}
export function reportingPeriodLabel(from: string, to: string): string {
  const start = new Date(`${from}T00:00:00Z`); const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return `${from} to ${to}`;
  if (start.getUTCDate() === 1 && end.getTime() === Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)) return monthFormat.format(start);
  return `${displayDateFormat.format(start)} to ${displayDateFormat.format(new Date(end.getTime() - 86400000))}`;
}
const salesWithoutPurchase = (count: number) => `${count} ${count === 1 ? 'sale needs' : 'sales need'} purchase-cost review`;

export type ReagentLifetime = { salesPaise: string; knownGpPaise: string; lines: number; missingCostLines: number };
export function reagentLifetime(targetId: string, lines: NonNullable<EconomicsWorkspaceData['attributionLines']>): ReagentLifetime {
  let sales = BigInt(0); let gp = BigInt(0); let count = 0; let missing = 0;
  for (const line of lines) {
    if (line.targetId !== targetId || line.status === 'instrument_billing') continue;
    count += 1;
    if (/^-?\d+$/.test(line.revenuePaise)) sales += BigInt(line.revenuePaise);
    if (line.gpPaise != null && /^-?\d+$/.test(line.gpPaise)) gp += BigInt(line.gpPaise); else missing += 1;
  }
  return { salesPaise: sales.toString(), knownGpPaise: gp.toString(), lines: count, missingCostLines: missing };
}

function InlineMetric({ label, value, hint, emphasis = false }: { label: string; value: string; hint?: string; emphasis?: boolean }) {
  return <div className="min-w-0"><dt className="text-xs font-medium text-sf-muted">{label}</dt><dd className={emphasis ? `text-lg font-extrabold ${value === 'Unavailable' ? 'text-sf-subtle' : 'text-sf-strong'}` : value === 'Unavailable' ? 'text-sm font-semibold text-sf-subtle' : 'text-sm font-extrabold text-sf-strong'}>{value}</dd>{hint ? <p className="text-xs text-sf-muted">{hint}</p> : null}</div>;
}

function ReagentGpLead({ target, lifetime, period }: { target: EconomicTarget; lifetime?: ReagentLifetime; period?: string }) {
  const monthName = period ?? 'This month';
  if (target.approval === 'proposed') {
    return <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2"><InlineMetric emphasis label={`Reagent GP · ${monthName}`} value={reagentAmount(target, target.knownGpPaise)} hint="Pending approval" /></dl>;
  }
  if (target.salesFrom === null) return <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2"><InlineMetric emphasis label={`Reagent GP · ${monthName}`} value={reagentAmount(target, target.knownGpPaise)} hint={`on ${reagentAmount(target, target.revenuePaise)} sales${target.missingCostLines ? ` · ${salesWithoutPurchase(target.missingCostLines)}` : ''}`} /><InlineMetric emphasis label="Reagent GP since sale" value="Unavailable" hint="Instrument sale date needs review" /></dl>;
  if (!lifetime) {
    return <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2"><InlineMetric emphasis label={`Reagent GP · ${monthName}`} value={reagentAmount(target, target.knownGpPaise)} hint={`on ${reagentAmount(target, target.revenuePaise)} sales${target.missingCostLines ? ` · ${salesWithoutPurchase(target.missingCostLines)}` : ''}`} /></dl>;
  }
  const since = displayDate(target.salesFrom ?? target.effectiveFrom);
  const gpUnavailable = lifetime.lines > 0 && lifetime.missingCostLines === lifetime.lines;
  return <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
    <InlineMetric emphasis label={`Reagent GP · ${monthName}`} value={reagentAmount(target, target.knownGpPaise)} hint={`on ${reagentAmount(target, target.revenuePaise)} sales`} />
    <InlineMetric emphasis label={`Reagent GP since ${since}`} value={gpUnavailable ? 'Unavailable' : money(lifetime.knownGpPaise)} hint={`on ${money(lifetime.salesPaise)} sales · ${lifetime.lines} invoice ${lifetime.lines === 1 ? 'line' : 'lines'}${lifetime.missingCostLines ? ` · ${gpUnavailable ? '' : 'Partial · '}${lifetime.missingCostLines} without purchase cost` : ''}`} />
  </dl>;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="min-w-0 rounded-xl bg-sf-soft p-3"><dt className="text-xs font-medium text-sf-muted">{label}</dt><dd className={`mt-1 break-words ${value === 'Unavailable' ? 'text-sm font-semibold text-sf-subtle' : 'text-base font-extrabold text-sf-strong'}`}>{value}</dd>{hint ? <p className="mt-1 text-xs text-sf-muted">{hint}</p> : null}</div>;
}
function InvestmentPaybackReview({ target }: { target: EconomicTarget }) {
  const review = target.investmentReview;
  if (!review || target.pooledIn || target.approval !== 'approved') return null;
  const labels = { within_limit: 'Investment within review limit', planning_not_set: 'Expected target not set', review_required: 'Investment review required', limit_exceeded: 'Investment payback limit exceeded', positive_gp_required: 'Positive expected GP required', evidence_incomplete: 'Investment evidence review required', not_applicable: 'No upfront investment exposure' };
  const critical = review.status === 'limit_exceeded' || review.status === 'positive_gp_required';
  const warning = review.status === 'review_required' || review.status === 'evidence_incomplete';
  const planningNotSet = review.status === 'planning_not_set';
  const Icon = critical || warning ? AlertTriangle : CheckCircle2;
  const paybackLabel = review.expectedPaybackMonths == null ? 'Unavailable' : review.status === 'limit_exceeded' && review.expectedPaybackMonths <= review.exceptionMonths ? `Over ${review.exceptionMonths} months` : review.status === 'review_required' && review.expectedPaybackMonths <= review.reviewMonths ? `Over ${review.reviewMonths} months` : `${review.expectedPaybackMonths} months`;
  return <section aria-label="Investment payback review" className={`mt-3 rounded-xl border p-3 text-xs ${critical ? 'border-sf-danger-line bg-sf-danger-soft text-sf-danger' : warning ? 'border-sf-warning-line bg-sf-warning-soft text-sf-warning' : planningNotSet ? 'border-sf-line bg-sf-info-soft text-sf-info' : 'border-sf-success-line bg-sf-success-soft text-sf-success'}`}>
    <p className="flex items-center gap-2 font-bold"><Icon size={16} aria-hidden="true" />{labels[review.status]}</p>
    {planningNotSet ? <p className="mt-1 leading-5">Actual verified reagent GP still recovers the investment. Add an expected sales/GP target later only when planning is needed.</p> : <><p className="mt-1 leading-5">Expected investment payback: {paybackLabel}. Review above {review.reviewMonths} months; maximum {review.exceptionMonths} months.</p><p className="mt-1 leading-5">Uses current placement investment and the expected GP approved at placement start. Actual GP forecast is shown separately.</p></>}
    {review.approvedPaybackMonths != null ? <p className="mt-1 leading-5">Original approval: {review.approvedPaybackMonths.toLocaleString('en-IN', { maximumFractionDigits: 2 })} months{review.approvedDirectorException ? ' · director exception recorded' : ''}. Original approval history is retained.</p> : null}
    {critical || warning ? <p className="mt-1 font-semibold">Management review required. Tally billing and recorded recovery remain authoritative.</p> : null}
  </section>;
}
function ActualPaybackReview({ target }: { target: EconomicTarget }) {
  const review = target.forecastReview;
  if (!review || target.pooledIn || !['review_required', 'limit_exceeded', 'non_positive_gp'].includes(review.status)) return null;
  if (target.forecastMonths == null && review.status !== 'non_positive_gp') return null;
  const critical = review.status === 'limit_exceeded' || review.status === 'non_positive_gp';
  const threshold = critical ? review.exceptionMonths : review.reviewMonths;
  const months = target.forecastMonths == null ? 'Unavailable' : target.forecastMonths <= threshold ? `Over ${threshold} months` : `${target.forecastMonths} months`;
  return <section aria-label="Actual GP forecast review" className={`mt-3 rounded-xl border p-3 text-xs ${critical ? 'border-sf-danger-line bg-sf-danger-soft text-sf-danger' : 'border-sf-warning-line bg-sf-warning-soft text-sf-warning'}`}>
    <p className="flex items-center gap-2 font-bold"><AlertTriangle size={16} aria-hidden="true" />{review.status === 'non_positive_gp' ? 'Actual GP does not support recovery' : critical ? 'Actual recovery forecast exceeds limit' : 'Actual recovery forecast needs review'}</p>
    <p className="mt-1 leading-5">Actual recovery forecast: {months}. Review above {review.reviewMonths} months; maximum {review.exceptionMonths} months.</p>
    <p className="mt-1 leading-5">{review.status === 'non_positive_gp' ? 'Verified trailing reagent GP is zero or negative while investment remains outstanding.' : 'Based on outstanding investment and verified trailing reagent GP.'} Management review required.</p>
  </section>;
}

function ItemGroupMappingSummary({ target, data }: { target: EconomicTarget; data: EconomicsWorkspaceData }) {
  const mappings = (data.itemGroupMappings ?? [])
    .filter(row => row.companyId === target.companyId && row.modelId === target.modelId && (row.targetId === target.id || row.targetId === null))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || a.id.localeCompare(b.id));
  const catalog = (data.itemGroupCatalogs ?? [])
    .filter(row => row.companyId === target.companyId)
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0];
  return <details className="mt-3 rounded-xl border border-sf-line-soft p-3">
    <summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Item group mappings ({mappings.length})</summary>
    {mappings.length ? <ul className="mt-2 space-y-3 text-sm">{mappings.map(row => {
      const group = catalog?.groups.find(item => item.id === row.groupId);
      const membership = catalog?.current && group
        ? `Current Tally membership: ${group.itemCount} items.`
        : 'Group catalog needs sync or review; current Tally membership is unavailable.';
      return <li key={row.id} className="border-t border-sf-line-soft pt-2">
        <strong>{group?.name ?? row.groupId}</strong> · {row.effect}
        <p className="text-xs text-sf-muted">{row.effectiveFrom}{row.effectiveTo ? ` until ${row.effectiveTo} (exclusive)` : ' · open-ended'} · {membership}</p>
        <p className="text-xs text-sf-muted">{row.reason}</p>
      </li>;
    })}</ul> : <p className="mt-2 text-sm text-sf-muted">No item group mappings apply to this instrument.</p>}
    {mappings.length && (!catalog || !catalog.current) ? <p className="mt-2 text-xs text-sf-warning inline-flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" className="shrink-0" />The latest group catalog needs sync or review.</p> : null}
  </details>;
}

function recoveredInvestmentPaise(target: EconomicTarget): string | null {
  const billing = target.instrumentBillingPaise ?? '0';
  return /^-?\d+$/.test(target.recoveryPaise) && /^-?\d+$/.test(billing)
    ? (BigInt(target.recoveryPaise) - BigInt(billing)).toString() : null;
}
function recoveryPercent(recovered: string | null | undefined, investment: string | null | undefined): number | null {
  if (recovered == null || investment == null || !/^-?\d+$/.test(recovered) || !/^-?\d+$/.test(investment) || BigInt(investment) <= BigInt(0)) return null;
  const percent = (BigInt(recovered) * BigInt(100)) / BigInt(investment);
  return Number(percent < BigInt(0) ? BigInt(0) : percent > BigInt(100) ? BigInt(100) : percent);
}
function PaybackTimeline({ target, policyWindowMonths, businessDate }: { target: EconomicTarget; policyWindowMonths: number; businessDate?: string }) {
  const review = target.forecastReview;
  if (target.pooledIn || target.approval !== 'approved' || !review || /^0+$/.test(target.capitalPaise) || /^0+$/.test(target.outstandingPaise)) return null;
  if (review.status === 'non_positive_gp') return <p className="mt-2 flex items-center gap-1.5 text-xs text-sf-danger"><AlertTriangle size={14} aria-hidden="true" className="shrink-0" />Not paying back: verified reagent GP is zero or negative.</p>;
  if (target.forecastMonths == null) return <p className="mt-2 text-xs text-sf-muted">{target.health === 'data_incomplete' ? 'Payback date waits for complete data.' : `Payback date needs ${policyWindowMonths} months of complete data.`}</p>;

  const months = target.forecastMonths;
  const axisMax = Math.min(review.exceptionMonths * 2, Math.max(review.exceptionMonths, Math.ceil(months)));
  const ticks = niceTicks(0, axisMax, 4).ticks.filter(tick => tick <= axisMax);
  const position = Math.min(months, axisMax) / axisMax * 100;
  const reviewPosition = review.reviewMonths / axisMax * 100;
  const maximumPosition = review.exceptionMonths / axisMax * 100;
  const closeMarks = Math.abs(reviewPosition - maximumPosition) < 20;
  const status = review.status;
  const tone = {
    within_limit: { line: 'bg-sf-success/60', dot: 'bg-sf-success', text: 'text-sf-success' },
    review_required: { line: 'bg-sf-warning/60', dot: 'bg-sf-warning', text: 'text-sf-warning' },
    limit_exceeded: { line: 'bg-sf-danger/60', dot: 'bg-sf-danger', text: 'text-sf-danger' },
  } as const;
  const statusTone = tone[status === 'within_limit' || status === 'review_required' || status === 'limit_exceeded' ? status : 'limit_exceeded'];
  const statusLabel = status === 'within_limit' ? 'within limit' : status === 'review_required' ? 'needs review' : 'over maximum';
  const StatusIcon = status === 'within_limit' ? CheckCircle2 : AlertTriangle;
  const alignmentClass = (positionPercent: number) => positionPercent <= 10 ? 'translate-x-0' : positionPercent >= 90 ? '-translate-x-full' : '-translate-x-1/2';
  let paybackMonth: string | null = null;
  if (businessDate) {
    const date = new Date(`${businessDate}T00:00:00Z`);
    if (!Number.isNaN(date.getTime())) {
      date.setUTCMonth(date.getUTCMonth() + Math.round(months));
      paybackMonth = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
    }
  }
  return <figure data-payback-timeline data-payback-status={status} aria-label={`Payback: about ${months} months from today; review above ${review.reviewMonths}, maximum ${review.exceptionMonths}`} className="mt-3 min-w-0">
    <div className="relative h-7 text-[10px] text-sf-muted">
      <span className={`absolute whitespace-nowrap ${alignmentClass(reviewPosition)}`} style={{ left: `${reviewPosition}%` }}>{closeMarks ? null : `Review ${review.reviewMonths}`}</span>
      <span className={`absolute whitespace-nowrap text-sf-danger ${alignmentClass(maximumPosition)}`} style={{ left: `${maximumPosition}%` }}>Max {review.exceptionMonths}</span>
      {closeMarks ? <span className={`absolute top-3 whitespace-nowrap text-sf-warning ${alignmentClass(reviewPosition)}`} style={{ left: `${reviewPosition}%` }}>Review {review.reviewMonths}</span> : null}
    </div>
    <div className="relative h-1 rounded-full bg-sf-line-soft">
      <div className={`absolute left-0 top-0 h-full rounded-full ${statusTone.line}`} style={{ width: `${position}%` }} />
      <span aria-hidden="true" className="absolute top-1/2 h-1.5 w-px -translate-y-1/2 bg-sf-warning" style={{ left: `${reviewPosition}%` }} />
      <span aria-hidden="true" className="absolute top-1/2 h-1.5 w-px -translate-y-1/2 bg-sf-danger" style={{ left: `${maximumPosition}%` }} />
      <span aria-hidden="true" className={`absolute top-1/2 h-2.5 w-2.5 ${months > axisMax ? '-translate-x-full' : '-translate-x-1/2'} -translate-y-1/2 rounded-full border-2 border-white ${statusTone.dot}`} style={{ left: `${position}%` }} />
      {months > axisMax ? <span data-payback-clamped className="absolute right-0 -top-4 text-sm font-bold text-sf-strong">›</span> : null}
    </div>
    <div className="relative mt-1 h-3 text-[10px] text-sf-muted">{ticks.map((tick, index) => {
      const tickPosition = tick / axisMax * 100;
      return <span key={tick} className={`absolute whitespace-nowrap ${alignmentClass(tickPosition)}`} style={{ left: `${tickPosition}%` }}>{index === 0 ? 'Today' : `${tick} mo`}</span>;
    })}</div>
    <p className="mt-2 flex flex-wrap items-center gap-x-1 text-xs text-sf-body">Pays back in about {months} months{paybackMonth ? ` (${paybackMonth})` : ''}<span className={`inline-flex items-center gap-1 ${statusTone.text}`}><StatusIcon size={12} aria-hidden="true" />{statusLabel}</span></p>
  </figure>;
}
function InvestmentRecovery({ target, policyWindowMonths, businessDate }: { target: EconomicTarget; policyWindowMonths: number; businessDate?: string }) {
  if (target.pooledIn) return null;
  const billing = target.instrumentBillingPaise ?? '0';
  const recovered = recoveredInvestmentPaise(target);
  const investment = target.netInvestmentPaise ?? target.capitalPaise;
  const pending = target.approval === 'proposed';
  const surplus = pending ? null : recoverySurplusPaise(target.capitalPaise, target.recoveryPaise);
  const percent = pending ? null : recoveryPercent(recovered, investment);
  return <section aria-label="Investment and recovery" className="mt-4 rounded-xl border border-sf-line-soft p-3">
    {pending ? <p className="text-sm text-sf-muted">Investment {money(investment)} · recovery starts after approval</p> : <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><span><span className="text-base font-extrabold text-sf-strong">{money(recovered)}</span> <span className="text-sm text-sf-muted">recovered of {money(investment)}</span></span><span className="text-sm text-sf-muted">Balance <strong className="text-sf-strong">{money(target.outstandingPaise)}</strong></span></p>}
    {percent !== null ? <figure aria-label="Recovery progress" title={`${percent}% recovered`} className="mt-2 h-2 overflow-hidden rounded-full bg-sf-line-soft"><div className={`h-full rounded-full ${percent >= 100 ? 'bg-sf-success' : 'bg-sf-accent'}`} style={{ width: `${percent}%` }} /></figure> : null}
    <PaybackTimeline target={target} policyWindowMonths={policyWindowMonths} businessDate={businessDate} />
    <details className="mt-2"><summary className="cursor-pointer text-xs font-bold text-sf-brand">Breakdown</summary>
    <dl className="mt-3 grid gap-2 sm:grid-cols-3">
      <Metric label="Investment" value={money(investment)} hint="Instrument cost less net instrument billing" />
      <Metric label="Capital recovered" value={pending ? 'Pending approval' : money(recovered)} hint={pending ? 'Reagent GP has not been calculated yet' : target.missingCostLines ? 'Verified GP and contributions only; costs still need review' : 'Cumulative reagent GP and eligible contributions'} />
      {surplus ? <Metric label="Surplus above investment" value={money(surplus)} hint={`Recovered ${money(target.recoveryPaise)} against ${money(target.capitalPaise)}`} /> : <Metric label="Balance to recover" value={money(target.outstandingPaise)} hint={pending ? 'Before reagent GP review' : target.missingCostLines ? 'Provisional while costs need review' : 'After recorded recovery'} />}
    </dl>
    <p className="mt-3 text-xs text-sf-muted">Instrument cost {money(target.capitalPaise)} · Instrument billed {money(billing)}. Recovery is economic recovery, not cash collected.</p>
    </details>
  </section>;
}

const approvalLabel: Record<EconomicTarget['approval'], string> = { approved: 'Approved', proposed: 'Proposed', rejected: 'Rejected' };
export function EconomicTargetCard({ target, selected, pooledInName, expanded, onToggle, children, lifetime, period, policyWindowMonths = 3, businessDate, onReviewCosts, reagentAction }: { target: EconomicTarget; selected?: boolean; pooledInName?: string; expanded?: boolean; onToggle?: () => void | Promise<boolean>; children?: ReactNode; lifetime?: ReagentLifetime; period?: string; policyWindowMonths?: number; businessDate?: string; onReviewCosts?: () => void; reagentAction?: ReactNode }) {
  const toggle = useInstrumentDetailAction(async () => (await onToggle?.()) !== false);
  const missingCost = target.approval === 'proposed' ? 0 : lifetime?.missingCostLines ?? target.missingCostLines;
  return <article className={`min-w-0 rounded-2xl border bg-white p-4 shadow-sm sm:p-5 ${selected ? 'border-sf-accent ring-2 ring-sf-accent/20' : 'border-sf-line-soft'}`}>
     <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-semibold text-sf-muted">{target.customerName}{target.kind === 'group' ? ' · group' : ''}</p><h3 className="mt-1 break-words text-lg font-extrabold text-sf-ink">{target.name}</h3>{target.kind === 'placement' && target.instrumentSerialNumber ? <p className="mt-1 text-xs text-sf-muted">Instrument SN {target.instrumentSerialNumber} · placed here since {displayDate(target.effectiveFrom)}{target.instrumentMovedFrom ? ` · previously at ${target.instrumentMovedFrom}` : ''}</p> : null}<p className="mt-1 text-xs text-sf-muted">Since {displayDate(target.effectiveFrom)}{target.effectiveTo ? ` to ${displayDate(target.effectiveTo)}` : ''} · {approvalLabel[target.approval]}</p></div><EconomicHealthBadge health={target.health} /></div>
    <ReagentGpLead target={target} lifetime={lifetime} period={period} />
    {missingCost > 0 ? onReviewCosts
      ? <button type="button" onClick={onReviewCosts} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-sf-warning-line bg-sf-warning-soft px-3 text-sm font-bold text-sf-warning"><AlertTriangle size={16} aria-hidden="true" />{salesWithoutPurchase(missingCost)} · See To do</button>
      : <p className="mt-3 inline-flex items-center gap-2 rounded-lg border border-sf-warning-line bg-sf-warning-soft px-3 py-2 text-sm font-bold text-sf-warning"><AlertTriangle size={16} aria-hidden="true" />{salesWithoutPurchase(missingCost)}</p> : null}
    {target.approval !== 'proposed' && (target.freeLines ?? 0) > 0 ? <p className="mt-2 text-xs text-sf-muted">Free lines: {target.freeLines}, cost {money(target.freeCostPaise)}</p> : null}
    {target.pooledIn ? <p className="mt-3 rounded-full border border-sf-line bg-sf-info-soft px-3 py-1.5 text-xs font-bold text-sf-info inline-flex items-center gap-1"><Info size={12} aria-hidden="true" className="shrink-0" />Pooled in {pooledInName ?? 'an approved group'} · recovery is reported for the group</p> : null}
    {target.approval === 'proposed' ? <p className="mt-3 rounded-xl bg-sf-info-soft p-3 text-sm text-sf-info inline-flex items-center gap-1"><Info size={14} aria-hidden="true" className="shrink-0" />Waiting for approval. Reagent sales are counted after approval.</p> : null}
    <InvestmentRecovery target={target} policyWindowMonths={policyWindowMonths} businessDate={businessDate} />
    {reagentAction}
    {onToggle ? <button type="button" onClick={toggle.run} disabled={toggle.waiting} aria-busy={toggle.waiting} aria-expanded={expanded} className="mt-4 inline-flex min-h-10 items-center gap-1 rounded-lg border border-sf-line px-3 text-sm font-bold text-sf-brand">{expanded ? <>Hide sales &amp; items</> : <>Sales &amp; items</>}{toggle.waiting ? <span className="ml-2 text-xs">Loading…</span> : null}</button> : null}{toggle.failed ? <InstrumentDetailFailure action={toggle} /> : null}{expanded ? <div className="mt-4 space-y-4">{children}</div> : null}
  </article>;
}

export function CumulativeFinancialBreakdown({ target, lifetime = target.reagentLifetime }: { target: EconomicTarget; lifetime?: ReagentLifetime }) {
  const saleDate = target.salesFrom === null ? null : target.salesFrom ?? target.effectiveFrom;
  const gpUnavailable = !lifetime || (lifetime.lines > 0 && lifetime.missingCostLines === lifetime.lines);
  const cumulativeSurplus = target.approval === 'proposed' ? null : recoverySurplusPaise(target.capitalPaise, target.recoveryPaise);
  const sales = saleDate && lifetime ? reagentAmount(target, lifetime.salesPaise) : 'Unavailable';
  const gp = saleDate && lifetime && !gpUnavailable ? reagentAmount(target, lifetime.knownGpPaise) : 'Unavailable';
  return <section aria-label="Cumulative financial breakdown">
    {target.capitalSource ? <p>Capital source: {target.capitalSource === 'tally_purchase' ? 'Verified Tally purchase' : 'Manual historical value with evidence'}.</p> : null}
    <p className="mt-3 text-sm text-sf-muted">{saleDate ? `Cumulative since ${displayDate(saleDate)}. The monthly report below uses its own selected period.` : 'Instrument sale date needs review.'} Recovery is economic recovery, not cash collected.</p>
    <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {!target.pooledIn ? <>
        <Metric label="Instrument cost" value={money(target.capitalPaise)} />
        {target.netInvestmentPaise !== undefined ? <>
          <Metric label="Instrument billing" value={money(target.instrumentBillingPaise)} hint="Net invoiced recovery; not cash receipts" />
          <Metric label="Net investment" value={money(target.netInvestmentPaise)} hint="Instrument cost less instrument billing" />
        </> : null}
        <Metric label="Recovered investment" value={target.approval === 'proposed' ? 'Pending approval' : money(recoveredInvestmentPaise(target))} hint="Cumulative reagent GP and eligible contributions; excludes instrument billing" />
        <Metric label="Total including instrument billing" value={money(target.recoveryPaise)} hint="Instrument billing plus recovered investment; not cash receipts" />
        {cumulativeSurplus ? <Metric label="Surplus above investment" value={money(cumulativeSurplus)} hint={`Recovered ${money(target.recoveryPaise)} against ${money(target.capitalPaise)}`} /> : <Metric label="Balance to recover" value={money(target.outstandingPaise)} />}
      </> : null}
      <Metric label="Reagent sales since sale" value={sales} hint={lifetime ? `${lifetime.lines} attributed invoice lines` : 'Lifetime evidence unavailable'} />
      <Metric label="Reagent GP since sale" value={gp} hint={lifetime?.missingCostLines ? `${gpUnavailable ? '' : 'Partial · '}${lifetime.missingCostLines} ${lifetime.missingCostLines === 1 ? 'line' : 'lines'} without purchase cost` : 'Actual net reagent sales less attributable Tally purchase cost'} />
      <Metric label="Status" value={healthLabel[target.health]} />
    </dl>
  </section>;
}

// Planning, payback and invoice detail kept for Administrators under Advanced.
export function EconomicTargetAdvancedDetails({ target }: { target: EconomicTarget }) {
  return <div>
    <InvestmentPaybackReview target={target} />
    <ActualPaybackReview target={target} />
    {!target.pooledIn ? <details open className="mt-3 rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Invoice and planning details</summary><dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2"><Metric label="Capital" value={money(target.capitalPaise)} /><Metric label="Instrument billing" value={money(target.instrumentBillingPaise ?? '0')} hint="Net invoiced recovery; not cash receipts" /><Metric label="Recovery" value={money(target.recoveryPaise)} hint="Instrument billing, recorded GP and contributions; not cash receipts" /><Metric label="Forecast" value={forecastLabel(target)} /></dl>{target.expectation ? <p className="mt-3 text-xs leading-5 text-sf-muted">Current expectation from {target.expectation.effectiveFrom}: revenue {money(target.expectation.monthlyRevenuePaise)}, GP {money(target.expectation.monthlyGpPaise)} monthly.</p> : <p className="mt-3 text-xs text-sf-muted">Expected sales / GP: not set. Investment and recorded recovery can be viewed without a planning target.</p>}</details> : null}
  </div>;
}

export function EconomicApprovalPreview({ target }: { target: EconomicTarget }) {
  const preview = target.approvalPreview;
  if (!preview) return <p className="mt-3 rounded-lg bg-sf-warning-soft p-3 text-xs text-sf-warning inline-flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" className="shrink-0" />Refresh to load the financial approval preview.</p>;
  const labels = { within_limit: 'Within approval limit', actuals_only: 'Ready for actual tracking', director_exception_required: 'Administrator approval required', limit_exceeded: 'Approval payback limit exceeded', missing_baseline: 'Placement-start baseline required', positive_gp_required: 'Positive expected GP required', evidence_incomplete: 'Instrument evidence review required', not_applicable: 'Placement cannot be approved' };
  const ready = preview.status === 'within_limit' || preview.status === 'actuals_only';
  const critical = preview.status === 'limit_exceeded' || preview.status === 'positive_gp_required';
  const rounded = preview.expectedPaybackMonths == null ? null : Number(preview.expectedPaybackMonths.toFixed(2));
  const payback = rounded == null ? 'Unavailable' : preview.status === 'limit_exceeded' && rounded <= preview.exceptionMonths ? `Over ${preview.exceptionMonths} months` : preview.status === 'director_exception_required' && rounded <= preview.reviewMonths ? `Over ${preview.reviewMonths} months` : `${rounded.toLocaleString('en-IN')} months`;
  const Icon = ready ? CheckCircle2 : AlertTriangle;
  return <section aria-label="Placement approval preview" className="mt-3 space-y-3">
    <p className={`flex items-center gap-2 rounded-lg border p-3 text-xs font-bold ${ready ? 'border-sf-success-line bg-sf-success-soft text-sf-success' : critical ? 'border-sf-danger-line bg-sf-danger-soft text-sf-danger' : 'border-sf-warning-line bg-sf-warning-soft text-sf-warning'}`}><Icon size={16} aria-hidden="true" />{labels[preview.status]}</p>
    <dl className="grid grid-cols-2 gap-2">
      <Metric label={target.kind === 'group' ? 'Pooled capital at start' : 'Instrument capital'} value={money(preview.capitalPaise)} />
      <Metric label="Instrument billing" value={money(preview.instrumentBillingPaise)} hint="Net invoiced recovery; not cash receipts" />
      <Metric label="Placement investment" value={money(preview.netInvestmentPaise)} />
      <Metric label="Expected monthly GP" value={preview.status === 'actuals_only' ? 'Not set' : money(preview.expectedMonthlyGpPaise)} />
      <Metric label="Expected investment payback" value={preview.status === 'actuals_only' ? 'Not set' : payback} />
    </dl>
    {preview.expectationEffectiveFrom ? <p className="text-xs text-sf-muted">Approval baseline from {/^\d{4}-\d{2}-\d{2}$/.test(preview.expectationEffectiveFrom) ? displayDate(preview.expectationEffectiveFrom) : preview.expectationEffectiveFrom}.</p> : null}
    {preview.status === 'actuals_only' ? <p className="text-xs leading-5 text-sf-muted">Expected sales and GP are optional. Approval starts attribution from verified Tally sales and purchase-cost evidence; a planning target can be added later.</p> : <><p className="text-xs leading-5 text-sf-muted">Investment = instrument capital − net instrument billing, with a minimum of zero. Expected payback = investment ÷ expected monthly reagent GP. Review above {preview.reviewMonths} months; maximum {preview.exceptionMonths} months.</p><p className="text-xs leading-5 text-sf-muted">This approval uses expected economics. Actual reagent GP and recovery are reported separately. Changed financial records require a refreshed review.</p></>}
  </section>;
}

export function ProposedTargetReview({ target, data, disabled, figuresUpdating = false, onSubmit }: { target: EconomicTarget; data: EconomicsWorkspaceData; disabled: boolean; figuresUpdating?: boolean; onSubmit: (event: SubmitEvent<HTMLFormElement>) => void }) {
  const [decision, setDecision] = useState('');
  const administratorRequired = target.approvalPreview?.status === 'director_exception_required';
  const administratorBlocked = administratorRequired && !data.canAdministrator;
  const canApprove = !figuresUpdating && !administratorBlocked && Boolean(data.generation && target.approvalPreview && ['within_limit', 'actuals_only', 'director_exception_required'].includes(target.approvalPreview.status));
  const administratorConfirmationRequired = administratorRequired && !!data.canAdministrator;
  return <div className="mt-3 rounded-xl border border-sf-line-soft p-3">
    <div className="flex flex-wrap justify-between gap-2"><strong className="break-words">{target.name}</strong><EconomicHealthBadge health="proposed" /></div>
    <p className="mt-1 text-xs text-sf-muted">{target.customerName} · version {target.version}</p>
    <p className="mt-1 text-xs text-sf-muted">Serial {target.instrumentSerialNumber || '—'} · installed {target.effectiveFrom} · net investment {money(target.netInvestmentPaise)}</p>
    <EconomicApprovalPreview target={target} />
    {figuresUpdating ? <p className="text-xs text-sf-warning">Figures updating</p> : null}
    {data.canApprove ? <form onSubmit={onSubmit} className="mt-3 grid gap-2"><fieldset disabled={disabled} className="grid gap-2">
      <input type="hidden" name="targetId" value={target.id} /><input type="hidden" name="expectedVersion" value={target.version} /><input type="hidden" name="expectedGeneration" value={data.generation ?? ''} />
      <label className="grid gap-1 text-xs font-semibold">Decision<select name="decision" required value={decision} onChange={event => setDecision(event.target.value)} className="min-h-10 rounded-lg border bg-white px-3 text-sm"><option value="" disabled>Select a decision…</option><option value="approved" disabled={!canApprove}>Approve</option><option value="rejected">Reject</option></select></label>
      <label className="grid gap-1 text-xs font-semibold">Decision reason<textarea name="reason" required minLength={3} rows={2} className="min-h-16 rounded-lg border px-3 py-2 text-sm" /></label>
      {administratorConfirmationRequired ? <label className="flex items-start gap-2 text-xs"><input name="directorException" type="checkbox" required={decision === 'approved'} className="mt-0.5" /> Administrator approval: I confirm this payback beyond the review band</label> : null}
      {administratorBlocked ? <p className="text-xs text-sf-muted">Needs an Administrator to approve (payback over {target.approvalPreview?.reviewMonths} months).</p> : null}
      {!canApprove && !administratorBlocked && !figuresUpdating ? <p className="text-xs text-sf-warning inline-flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" className="shrink-0" />Resolve the preview warning and refresh before approving. A rejection can still be recorded with a reason.</p> : null}
      <button disabled={disabled || (decision === 'approved' && !canApprove)} className="min-h-10 rounded-lg bg-sf-brand px-3 text-sm font-bold text-white disabled:opacity-50">Submit review</button>
    </fieldset></form> : null}
  </div>;
}

type Tab = 'Instruments' | 'Add instrument';
type EconomicsReadView = 'summary' | 'detail' | 'full';
const viewRank: Record<EconomicsReadView, number> = { summary: 0, detail: 1, full: 2 };
export function EconomicActionOptions({ data, instrument = false }: { data: Pick<EconomicsWorkspaceData, 'canAdministrator'>; instrument?: boolean }) {
  const labels: Partial<Record<EconomicAction, string>> = { create_target: 'Change site / new placement', close_target: 'Close instrument', record_capital: 'Record capital', record_observation: 'Record usage note', review_acquisition: 'Review acquisition' };
  return <>{(['register_historical_instrument', 'create_target', 'link_instrument_billing', 'review_acquisition', 'set_mapping', 'set_item_group_mapping', 'set_expectation', 'record_observation', 'record_capital', 'close_target', 'set_group_members', 'close_group_membership', 'set_allocation', 'close_allocation', 'set_policy', 'verify_cost', 'resolve_line'] as EconomicAction[]).filter(action => action !== 'set_policy' || data.canAdministrator).map(action => <option key={action} value={action}>{instrument ? labels[action] ?? titleFor[action] : titleFor[action]}</option>)}</>;
}

const fields: Record<string, Array<{ name: string; label: string; type?: string; required?: boolean; placeholder?: string }>> = {
  register_historical_instrument: [{ name: 'customerId', label: 'Customer', type: 'customer', required: true }, { name: 'installedOn', label: 'Confirmed installation date', type: 'date', required: true }, { name: 'reason', label: 'Installation verification evidence', required: true }],
  create_target: [
    { name: 'kind', label: 'Target kind', type: 'select', required: true }, { name: 'name', label: 'Target name', required: true }, { name: 'companyId', label: 'Tally company GUID', required: true },
    { name: 'customerId', label: 'Customer', type: 'customer', required: true }, { name: 'customerSourceId', label: 'Canonical customer GUID', required: true }, { name: 'siteId', label: 'Site ID', required: true },
    { name: 'installationId', label: 'Installation', type: 'installation' }, { name: 'modelId', label: 'Model ID', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true },
  ],
  set_mapping: [
    { name: 'effect', label: 'Effect', type: 'effect', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date' }, { name: 'reason', label: 'Reason', required: true },
  ],
  set_item_group_mapping: [
    { name: 'effect', label: 'Effect', type: 'effect', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date' }, { name: 'reason', label: 'Reason', required: true },
  ],
  set_expectation: [
    { name: 'targetId', label: 'Economic target', type: 'target', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true },
    { name: 'monthlyRevenuePaise', label: 'Monthly revenue (₹)', type: 'money', required: true }, { name: 'monthlyGpPaise', label: 'Monthly GP (₹)', type: 'money', required: true },
    { name: 'reason', label: 'Reason', required: true },
  ],
  record_observation: [{ name: 'targetId', label: 'Economic target', type: 'target', required: true }, { name: 'productId', label: 'Canonical reagent product', type: 'product', required: true }, { name: 'baseUnit', label: 'Base unit', required: true }, { name: 'windowFrom', label: 'Observation period starts', type: 'date', required: true }, { name: 'windowTo', label: 'Observation period ends (exclusive)', type: 'date', required: true }, { name: 'testCount', label: 'Tests completed', type: 'number', required: true }, { name: 'testsPerUnit', label: 'Tests per reagent unit', type: 'decimal', required: true }, { name: 'qcUnits', label: 'Quality control units', type: 'decimal' }, { name: 'openingStock', label: 'Opening stock (leave with closing stock blank, or enter both)', type: 'decimal' }, { name: 'closingStock', label: 'Closing stock (leave with opening stock blank, or enter both)', type: 'decimal' }, { name: 'netTransfers', label: 'Net transfers (signed)', type: 'decimal' }, { name: 'externalSupply', label: 'External supply units (separate evidence)', type: 'decimal' }, { name: 'evidenceReference', label: 'Evidence reference', required: true }],
  approve_target: [{ name: 'targetId', label: 'Proposed target', type: 'target', required: true }, { name: 'decision', label: 'Decision', type: 'decision', required: true }, { name: 'expectedVersion', label: 'Expected version', type: 'number', required: true }, { name: 'reason', label: 'Reason', required: true }, { name: 'directorException', label: 'Administrator approval: I confirm this payback beyond the review band', type: 'checkbox' }],
  close_target: [{ name: 'targetId', label: 'Target', type: 'target', required: true }, { name: 'expectedVersion', label: 'Expected version', type: 'number', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date', required: true }, { name: 'reason', label: 'Reason', required: true }],
  record_capital: [{ name: 'targetId', label: 'Target', type: 'capitalTarget', required: true }, { name: 'amountPaise', label: 'Signed amount (₹)', type: 'money', required: true }, { name: 'kind', label: 'Entry kind', type: 'capitalKind', required: true }, { name: 'effectiveDate', label: 'Effective date', type: 'date', required: true }, { name: 'reason', label: 'Reason', required: true }, { name: 'directorException', label: 'Administrator approval: I confirm this payback beyond the review band', type: 'checkbox' }],
  set_group_members: [{ name: 'targetId', label: 'Group target', type: 'group', required: true }, { name: 'placementId', label: 'Placement member', type: 'placement', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date' }],
  close_group_membership: [{ name: 'membershipId', label: 'Group membership', type: 'membership', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date', required: true }, { name: 'reason', label: 'Reason', required: true }],
  set_allocation: [{ name: 'companyId', label: 'Tally company GUID', required: true }, { name: 'customerSourceId', label: 'Canonical customer GUID', required: true }, { name: 'siteId', label: 'Site ID', required: true }, { name: 'productId', label: 'Tally product GUID', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date' }, { name: 'reason', label: 'Reason', required: true }],
  close_allocation: [{ name: 'allocationId', label: 'Open product allocation', type: 'allocation', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date', required: true }, { name: 'reason', label: 'Reason', required: true }],
  set_policy: [{ name: 'attractiveMonths', label: 'Attractive expected payback (months)', type: 'number', required: true }, { name: 'reviewMonths', label: 'Management can approve up to (months)', type: 'number', required: true }, { name: 'exceptionMonths', label: 'Maximum permitted approval payback (months)', type: 'number', required: true }, { name: 'forecastWindowMonths', label: 'Forecast window (months)', type: 'number', required: true }, { name: 'watchRevenuePercent', label: 'Watch revenue threshold (%)', type: 'number', required: true }, { name: 'criticalRevenuePercent', label: 'Critical revenue threshold (%)', type: 'number', required: true }, { name: 'reason', label: 'Reason', required: true }],
  verify_cost: [],
  claim_recovery: [{ name: 'caseId', label: 'Leakage case', type: 'case', required: true }, { name: 'sourceLineId', label: 'Follow-up sale source line', type: 'saleLine', required: true }, { name: 'shareBasisPoints', label: 'Share (basis points, up to 10000)', type: 'number', required: true }, { name: 'reason', label: 'Recovery evidence', required: true }],
  resolve_line: [{ name: 'sourceLineId', label: 'Current unresolved source line', type: 'reviewLine', required: true }, { name: 'originalSaleLineId', label: 'Verified original sale for return or credit', type: 'saleLine' }, { name: 'focReason', label: 'FOC reason when reviewing a zero-value sale', type: 'focReason' }, { name: 'reason', label: 'Review evidence', required: true }],
};
const titleFor: Record<string, string> = { register_historical_instrument: 'Register existing instrument', review_acquisition: 'Review acquisition revision', link_instrument_billing: 'Link instrument selling invoice', create_target: 'Create target', set_mapping: 'Set product mapping', set_item_group_mapping: 'Map item group to instrument', set_expectation: 'Set expectation', record_observation: 'Record consumption observation', approve_target: 'Review proposed target', close_target: 'Close target', record_capital: 'Record capital or contribution', set_group_members: 'Set group member', close_group_membership: 'Close group membership', set_allocation: 'Set product allocation', close_allocation: 'Close product allocation', set_policy: 'Set policy version', verify_cost: 'Verify sale cost', claim_recovery: 'Claim recovery', resolve_line: 'Review source line' };

function WorkspaceLineField({ field }: { field: (typeof fields[string])[number] }) {
  const [kind, setKind] = useState<EconomicLineFilter['kind']>('sale');
  const [selected, setSelected] = useState<SourceLine | null>(null);
  return <div className="grid min-w-0 gap-2">
    {field.type === 'reviewLine' ? <label className="grid gap-1 text-xs font-semibold">Line type<select value={kind} onChange={event => { setKind(event.target.value as EconomicLineFilter['kind']); setSelected(null); }} className="min-h-11 rounded-lg border border-sf-line bg-white px-3 text-sm"><option value="sale">Sale</option><option value="return">Return</option><option value="credit">Credit note</option><option value="purchase_return">Purchase return</option></select></label> : null}
    <EconomicLinePicker key={kind} filter={{ kind }} name={field.name} label={field.label} value={selected} onChange={setSelected} required={field.required} placeholder="Select…" optionLabel={row => `${row.date} · ${row.kind} · ${row.productName ? `${row.productName} (${row.productId})` : row.productId} · ${row.quantity} ${row.unit} · ${money(row.netSalesPaise)}`} />
  </div>;
}

function Field({ field, data, targets, model, defaultTargetId = '', defaultInstallationId = '' }: { defaultTargetId?: string; defaultInstallationId?: string; field: (typeof fields[string])[number]; data: EconomicsWorkspaceData; targets: EconomicTarget[]; model?: { value: string; locked: boolean; onChange: (value: string) => void } }) {
  const [selectedProduct, setSelectedProduct] = useState<EconomicProduct | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [siteId, setSiteId] = useState('');
  const [siteCustomerSourceId, setSiteCustomerSourceId] = useState('');
  const siteOptions = useMemo(() => field.name === 'siteId'
    ? [...new Map(data.targets.map(target => [JSON.stringify([target.customerSourceId, target.siteId]), target])).values()]
      .sort((a, b) => a.customerName.localeCompare(b.customerName) || a.siteId.localeCompare(b.siteId))
    : [], [field.name, data.targets]);
  const existingSites = [...new Set(siteOptions.filter(target => target.customerSourceId === siteCustomerSourceId).map(target => target.siteId))];
  const typedSite = siteId.trim();
  const warnSite = typedSite !== '' && existingSites.length > 0 && !existingSites.includes(siteId);
  const similarSite = existingSites.find(existing => existing.replace(/\s/g, '').toLowerCase() === typedSite.replace(/\s/g, '').toLowerCase());
  const productOptions = useProductOptions(productQuery);
  if (field.name === 'targetId' && defaultTargetId && (field.type !== 'group' || targets.find(row => row.id === defaultTargetId)?.kind === 'group')) return <input type="hidden" name={field.name} value={defaultTargetId} />;
  if (field.type === 'product') return <EconomicProductPicker name={field.name} label={field.label} required={field.required} value={selectedProduct} onChange={setSelectedProduct} />;
  if (field.type === 'saleLine' || field.type === 'reviewLine') return <WorkspaceLineField field={field} />;
  const common = { 'aria-label': field.label, id: field.name, name: field.name, required: field.required, className: 'min-h-10 min-w-0 w-full rounded-lg border border-sf-line bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-sf-accent' };
  let input: ReactNode;
  if (field.type === 'checkbox') input = <input {...common} type="checkbox" className="size-5 accent-sf-accent" />;
  else if (field.type === 'select' || field.type === 'effect' || field.type === 'decision' || field.type === 'capitalKind' || field.type === 'customer' || field.type === 'installation' || field.type === 'target' || field.type === 'capitalTarget' || field.type === 'group' || field.type === 'placement' || field.type === 'case' || field.type === 'membership' || field.type === 'allocation' || field.type === 'focReason') {
    let options: [string, string][] = [];
    if (field.type === 'select') options = [['placement', 'Placement'], ['group', 'Group']];
    if (field.type === 'effect') options = [['include', 'Include'], ['exclude', 'Exclude']];
    if (field.type === 'decision') options = [['approved', 'Approve'], ['rejected', 'Reject']];
    if (field.type === 'capitalKind') options = [['capital', 'Capital'], ['contribution', 'Contribution']];
    if (field.type === 'customer') options = data.customers.map(row => [row.id, row.name]);
    if (field.type === 'installation') options = data.installations.map<[string, string]>(row => [row.id, `${row.name} · ${row.serialNumber} · ${row.customerName}${row.movedFrom ? ` · moved from ${row.movedFrom}` : ''}`]);
    if (field.type === 'target') options = targets.map<[string, string]>(row => [row.id, `${row.name} · ${row.customerName}`]);
    if (field.type === 'capitalTarget') options = targets.filter(row => !row.pooledIn).map<[string, string]>(row => [row.id, `${row.name} · ${row.customerName}`]);
    if (field.type === 'group') options = targets.filter(row => row.kind === 'group').map<[string, string]>(row => [row.id, `${row.name} · ${row.customerName}`]);
    if (field.type === 'placement') options = targets.filter(row => row.kind === 'placement').map<[string, string]>(row => [row.id, `${row.name} · ${row.customerName}`]);
    if (field.type === 'case') options = data.cases.map<[string, string]>(row => [row.id, `${row.title} · ${row.status}`]);
    if (field.type === 'membership') options = (data.groupMemberships ?? []).map<[string, string]>(row => [row.id, `${targets.find(target => target.id === row.groupId)?.name ?? row.groupId} → ${targets.find(target => target.id === row.placementId)?.name ?? row.placementId} · ${row.effectiveFrom}${row.effectiveTo ? ` to ${row.effectiveTo}` : ' active'}`]);
    if (field.type === 'allocation') options = (data.allocations ?? []).filter(row => !row.effectiveTo).map<[string, string]>(row => [row.id, `${row.productId} · ${row.siteId} · since ${row.effectiveFrom}`]);
    if (field.type === 'focReason') options = [['installation', 'Installation'], ['training', 'Training'], ['quality_control', 'Quality control'], ['replacement', 'Replacement'], ['commercial_support', 'Commercial support'], ['other', 'Other']];
    input = <select {...common} defaultValue={field.name === 'targetId' ? defaultTargetId : field.type === 'installation' ? defaultInstallationId : ''}>{!field.required ? <option value="">None</option> : <option value="" disabled>Select…</option>}{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>;
  } else if (field.name === 'siteId') input = <>
    <input {...common} list="economic-site-options" value={siteId} onChange={event => {
      setSiteId(event.currentTarget.value);
      const customer = event.currentTarget.form?.elements.namedItem('customerSourceId');
      setSiteCustomerSourceId(customer instanceof HTMLInputElement ? customer.value : '');
    }} />
    <datalist id="economic-site-options">{siteOptions.map(target => <option key={JSON.stringify([target.customerSourceId, target.siteId])} value={target.siteId}>{target.customerName}</option>)}</datalist>
    {/* oxlint-disable-next-line jsx-a11y/no-redundant-roles -- Keep the explicitly required status role on the site warning. */}
    {warnSite ? <output className="text-xs text-sf-warning" role="status">{`This lab already uses site "${existingSites.join('", "')}". A different site name stops reagents without a site from counting.${similarSite ? ` Did you mean "${similarSite}"?` : ''}`}</output> : null}
  </>;
  else input = <><input {...common} onChange={field.name === 'productId' ? event => setProductQuery(event.target.value) : undefined} list={field.name === 'productId' ? 'economic-product-options' : undefined} type={field.type === 'money' || field.type === 'decimal' ? 'text' : field.type ?? 'text'} inputMode={field.type === 'money' || field.type === 'decimal' ? 'decimal' : field.type === 'number' ? 'numeric' : undefined} min={field.name === 'testsPerUnit' ? '0.001' : ['testCount', 'qcUnits', 'externalSupply'].includes(field.name) ? '0' : undefined} step={field.type === 'decimal' ? 'any' : field.type === 'number' ? '1' : undefined} placeholder={field.placeholder} />{field.name === 'productId' ? <datalist id="economic-product-options">{productOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</datalist> : null}</>;
  if (model) input = <><input {...common} className={model.locked ? `${common.className} bg-sf-soft text-sf-muted cursor-not-allowed` : common.className} value={model.value} readOnly={model.locked} onChange={event => model.onChange(event.target.value)} aria-describedby={model.locked ? 'instrument-model-hint' : undefined} />{model.locked ? <span id="instrument-model-hint" className="text-xs font-normal text-sf-muted">Locked to this instrument&apos;s model.</span> : null}</>;
  return <label htmlFor={field.name} className="grid gap-1.5 text-xs font-semibold text-sf-body">{field.label}{input}</label>;
}

function ExpectationProductInput({ index }: { index: number }) {
  const [selectedProduct, setSelectedProduct] = useState<EconomicProduct | null>(null);
  return <EconomicProductPicker name={`itemProductId${index}`} label="Canonical product GUID" value={selectedProduct} onChange={setSelectedProduct} />;
}

function ExpectationProductRows() {
  const [count, setCount] = useState(1);
  return <section aria-label="Expected reagent products" className="grid gap-3 rounded-xl border border-sf-line-soft p-3 sm:col-span-2"><div><h3 className="text-sm font-bold text-sf-strong">Expected reagent products</h3><p className="text-xs text-sf-muted">Add no more than five products. Each product needs its own base unit and monthly quantity, price and cost.</p></div>{Array.from({ length: count }, (_, index) => <fieldset key={index} className="grid gap-2 rounded-lg bg-sf-soft p-3 sm:grid-cols-2"><legend className="px-1 text-xs font-bold text-sf-body">Product {index + 1}</legend><ExpectationProductInput index={index} /><label className="grid gap-1 text-xs font-semibold">Base unit<input name={`itemBaseUnit${index}`} className="min-h-10 rounded-lg border border-sf-line bg-white px-3 text-sm" /></label><label className="grid gap-1 text-xs font-semibold">Expected units per month<input name={`itemUnits${index}`} type="number" min="0" step="0.000001" className="min-h-10 rounded-lg border border-sf-line bg-white px-3 text-sm" /></label><label className="grid gap-1 text-xs font-semibold">Expected unit price (₹)<input name={`itemPrice${index}`} inputMode="decimal" className="min-h-10 rounded-lg border border-sf-line bg-white px-3 text-sm" /></label><label className="grid gap-1 text-xs font-semibold sm:col-span-2">Expected unit cost (₹)<input name={`itemCost${index}`} inputMode="decimal" className="min-h-10 rounded-lg border border-sf-line bg-white px-3 text-sm" /></label></fieldset>)}{count < 5 ? <button type="button" onClick={() => setCount(current => current + 1)} className="min-h-10 justify-self-start rounded-lg border border-sf-line px-3 text-sm font-bold text-sf-brand">Add another product</button> : null}</section>;
}

type SavedInstrumentEntity = { action: EconomicAction; id: string; key: string };
type SubmitCommand = (event: SubmitEvent<HTMLFormElement>, action: EconomicAction) => Promise<{ entityId?: string } | void>;
export function CommandForm({ action, data, disabled, busy, onSubmit, label, simpleMapping = false, defaultTargetId = '', linearAcquisition = false, defaultInstallationId = '' }: { action: EconomicAction; data: EconomicsWorkspaceData; disabled: boolean; busy: boolean; onSubmit: SubmitCommand; label?: string; simpleMapping?: boolean; defaultTargetId?: string; linearAcquisition?: boolean; defaultInstallationId?: string }) {
  const targets = data.targets;
  const [acquisitionStep, setAcquisitionStep] = useState(2);
  const [installationId, setInstallationId] = useState(defaultInstallationId);
  const [typedModelId, setTypedModelId] = useState('');
  const lockedModelId = action === 'create_target' ? data.installations.find(row => row.id === installationId)?.modelId : null;
  const [acquisitionBlocked, setAcquisitionBlocked] = useState(false);
  const [capitalTargetId, setCapitalTargetId] = useState(defaultTargetId);
  const [capitalAmount, setCapitalAmount] = useState('');
  const [capitalKind, setCapitalKind] = useState('capital');
  const capitalTarget = targets.find(row => row.id === capitalTargetId);
  const amountPaise = capitalPreviewPaise(capitalAmount);
  const capitalBeyondReview = action === 'record_capital' && capitalKind === 'capital' && capitalBeyondManagementReview(capitalTarget, amountPaise, data.policy.reviewMonths);
  const capitalBlocked = capitalBeyondReview && !data.canAdministrator;
  const [mappingTargetId, setMappingTargetId] = useState(defaultTargetId);
  const mappingTarget = targets.find(row => row.id === mappingTargetId);
  const mappingFrom = mappingTarget?.salesFrom;
  return <form onChange={event => { const input = event.target; if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return; if (action === 'create_target' && input.name === 'installationId') setInstallationId(input.value); if (input.name === 'targetId') setCapitalTargetId(input.value); if (input.name === 'amountPaise') setCapitalAmount(input.value); if (input.name === 'kind') setCapitalKind(input.value); }} onSubmit={event => { if (capitalBlocked || acquisitionBlocked) { event.preventDefault(); return; } void onSubmit(event, action); }} className="mt-3 grid gap-2 sm:grid-cols-2 [&_input]:min-h-11 [&_select]:min-h-11 lg:[&_input]:min-h-9 lg:[&_select]:min-h-9"><fieldset disabled={disabled} className="contents">
    {action === 'set_mapping' ? <EconomicMappingIdentityFields key={data.generation} data={data} simpleOnly={simpleMapping} onTargetChange={setMappingTargetId} defaultTargetId={defaultTargetId} /> : null}
    {action === 'set_item_group_mapping' ? <ItemGroupMappingFields key={data.generation} data={data} onTargetChange={setMappingTargetId} defaultTargetId={defaultTargetId} /> : null}
    {action === 'link_instrument_billing' ? <InstrumentBillingFields data={data} defaultTargetId={defaultTargetId} /> : null}
    {action === 'review_acquisition' ? <AcquisitionReviewFields items={data.acquisitionReviewItems ?? []} targets={targets} groupMemberships={data.groupMemberships} canAdministrator={!!data.canAdministrator} reviewMonths={data.policy.reviewMonths} defaultTargetId={defaultTargetId} onBlockedChange={setAcquisitionBlocked} /> : null}
    {action === 'register_historical_instrument' ? <HistoricalInstrumentFields /> : null}
    {linearAcquisition ? <div className="sm:col-span-2"><button type="button" aria-expanded={acquisitionStep === 2} onClick={() => setAcquisitionStep(2)} className="min-h-11 w-full text-left">2. Lab / site{acquisitionStep > 2 ? ' · Selected' : ''}</button><button type="button" aria-expanded={acquisitionStep === 3} onClick={() => setAcquisitionStep(3)} className="min-h-11 w-full text-left">3. Purchase and customer invoice</button></div> : null}
    {action === 'create_target' ? <div hidden={linearAcquisition && acquisitionStep !== 3} className="sm:col-span-2"><InstrumentAcquisitionFields /></div> : null}
    {action === 'verify_cost' ? <PurchaseCostVerificationFields attributionLines={data.attributionLines ?? []} /> : null}
    {action === 'set_allocation' ? <EconomicAllocationRows targets={targets} /> : null}
    {action === 'set_mapping' || action === 'set_item_group_mapping' ? <MappingOptions key={`${data.generation}:${mappingTargetId}`} data={data} defaultFrom={mappingFrom} /> : null}
    {fields[action]?.filter(field => action !== 'set_mapping' && action !== 'set_item_group_mapping' && (field.name !== 'directorException' || !!data.canAdministrator)).map(field => <div key={field.name} hidden={Boolean(field.name === 'targetId' && defaultTargetId && (field.type !== 'group' || targets.find(row => row.id === defaultTargetId)?.kind === 'group')) || (linearAcquisition && (['customerId', 'customerSourceId', 'siteId', 'installationId'].includes(field.name) ? acquisitionStep !== 2 : acquisitionStep !== 3))} className="min-w-0"><Field field={field} data={data} defaultTargetId={defaultTargetId} defaultInstallationId={defaultInstallationId} targets={targets} model={action === 'create_target' && field.name === 'modelId' ? { value: lockedModelId || typedModelId, locked: !!lockedModelId, onChange: setTypedModelId } : undefined} /></div>)}
    {capitalBlocked ? <p className="text-xs text-sf-muted sm:col-span-2">Needs an Administrator to approve (payback over {data.policy.reviewMonths} months).</p> : null}
    {action === 'set_expectation' ? <ExpectationProductRows /> : null}
    {linearAcquisition && acquisitionStep === 2 ? <button type="button" onClick={() => setAcquisitionStep(3)} className="min-h-11 border border-sf-line px-3 sm:col-span-2">Continue to purchase and customer invoice</button> : <button disabled={disabled || capitalBlocked || acquisitionBlocked} className="min-h-11 justify-self-start rounded bg-sf-brand px-4 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2 lg:min-h-9">{busy ? 'Saving…' : label ?? titleFor[action]}</button>}
  </fieldset></form>;
}

const plainQuantity = (quantity: string) => quantity.includes('.') ? quantity.replace(/\.?0+$/, '') : quantity;
function ReagentSalesList({ target, data }: { target: EconomicTarget; data: EconomicsWorkspaceData }) {
  const rows = (data.attributionLines ?? []).filter(line => line.targetId === target.id).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const { refs: numbers } = useLineRefs({ companyId: target.companyId, customerSourceId: target.customerSourceId, generation: data.generation }, { enabled: rows.length > 0 });
  return <section aria-label="Instrument sales" className="overflow-hidden rounded-xl border border-sf-line-soft bg-white">
    <div className="p-3 sm:p-4"><h3 className="text-base font-extrabold">{target.name} · sales</h3><p className="mt-1 text-sm text-sf-muted">Tally invoices counted for this instrument. Purchase cost comes from Tally automatically.</p>{target.kind === 'placement' ? <ItemGroupMappingSummary target={target} data={data} /> : null}</div>
    {rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-sf-soft text-xs text-sf-muted"><tr>{['Date', 'Tally invoice', 'Item', 'Qty', 'Sales', 'Purchase cost', 'GP'].map(label => <th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row => { const billing = row.status === 'instrument_billing'; return <tr key={row.id} className="border-t border-sf-soft"><td className="whitespace-nowrap p-3">{displayDate(row.date)}</td><td className="p-3">{numbers.get(row.sourceLineId) ?? row.voucherId}</td><td className="p-3">{billing ? 'Instrument billing' : row.productName || row.productId}</td><td className="whitespace-nowrap p-3">{plainQuantity(row.quantity)} {row.unit}</td><td className="whitespace-nowrap p-3">{money(row.revenuePaise)}</td><td className="whitespace-nowrap p-3">{billing ? '—' : row.costPaise == null ? <span className="text-sf-warning inline-flex items-center gap-1"><TriangleAlert size={12} aria-hidden="true" className="shrink-0" />Cost unavailable</span> : money(row.costPaise)}</td><td className={`whitespace-nowrap p-3 font-semibold ${row.gpPaise == null ? 'text-sf-muted' : row.gpPaise.startsWith('-') ? 'text-sf-danger' : 'text-sf-success'}`}>{billing ? '—' : row.gpPaise == null ? '—' : money(row.gpPaise)}</td></tr>; })}</tbody></table></div>
      : <p className="px-5 pb-5 text-sm text-sf-muted">No sales are counted for this instrument yet.</p>}
  </section>;
}

type ItemRow = { productId: string; name: string };
function latestBy<T extends { effectiveFrom: string }>(rows: T[]): T | undefined {
  return rows.reduce<T | undefined>((latest, row) => !latest || row.effectiveFrom >= latest.effectiveFrom ? row : latest, undefined);
}
function ItemCommand({ action, fields, label, tone = 'plain', disabled, onSubmit }: { action: EconomicAction; fields: Record<string, string>; label: string; tone?: 'plain' | 'primary'; disabled: boolean; onSubmit: SubmitCommand }) {
  return <form onSubmit={event => void onSubmit(event, action)} className="inline">
    {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <button disabled={disabled} className={`min-h-11 rounded-lg px-3 text-sm font-bold disabled:opacity-50 ${tone === 'primary' ? 'bg-sf-brand text-white' : 'border border-sf-line text-sf-brand'}`}>{label}</button>
  </form>;
}
// Add or remove reagent items for one instrument. Removing stops counting from today and keeps earlier sales.
// Ticks are collected locally and saved together, so one save rebuilds economics once.
type ChecklistMember = { id: string; name: string; itemClass?: ItemClass };
type LabArea = { code: string; name: string };
type ItemCatalog = NonNullable<EconomicsWorkspaceData['itemGroupCatalogs']>[number];

function catalogGroupMembers(catalog: ItemCatalog | undefined, groupId: string): ChecklistMember[] {
  const groups = new Map(catalog?.groups.map(group => [group.id, group]) ?? []);
  return (catalog?.products ?? []).filter(product => {
    let current: string | null | undefined = product.groupId;
    const visited = new Set<string>();
    while (current && !visited.has(current)) {
      if (current === groupId) return true;
      visited.add(current); current = groups.get(current)?.parentId;
    }
    return false;
  }).map(({ id, name, itemClass }) => ({ id, name, ...(itemClass ? { itemClass } : {}) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Set when the workspace can send the user to Growth > Data health > Item areas, the one place to edit test types. */
const OpenItemAreasContext = createContext<((search: string) => void) | undefined>(undefined);

function itemAreaLookup(data: EconomicsWorkspaceData, companyId: string) {
  // Workspace rows already contain only the latest link, including null clears.
  const links = new Map((data.itemAreas ?? []).filter(row => row.companyId === companyId).map(row => [row.productId, row]));
  const areas = new Map<string, LabArea>((data.labAreas ?? []).map(area => [area.code, area]));
  return { links, areaOf: (id: string): (LabArea & { suggested?: boolean }) | null => { const link = links.get(id); const area = areas.get(link?.areaCode ?? ''); return area ? { ...area, ...(link?.source === 'suggested' ? { suggested: true } : {}) } : null; } };
}

function ItemChecklist({ members: allMembers, isCounted, setMany, toggle, locked, canEdit, groupLabel, groupId, areaOf, rowNote, labAreas, tools }: {
  members: ChecklistMember[]; isCounted: (id: string) => boolean; setMany: (ids: string[], desired: boolean) => void; toggle: (id: string, desired: boolean) => void;
  locked: boolean; canEdit: boolean; groupLabel: string; groupId: string; areaOf: (id: string) => (LabArea & { suggested?: boolean }) | null; rowNote: (id: string) => string | null;
  labAreas: readonly LabArea[]; tools?: (shown: ChecklistMember[]) => ReactNode;
}) {
  const openItemAreas = useContext(OpenItemAreasContext);
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState('ALL');
  const { reagents: members, instruments: hiddenInstruments, parts: hiddenParts } = splitItemsByClass(allMembers);
  const hiddenNote = hiddenItemsNote(hiddenInstruments.length, hiddenParts.length);
  const counts = new Map<string, number>();
  for (const item of members) { const code = areaOf(item.id)?.code ?? 'NONE'; counts.set(code, (counts.get(code) ?? 0) + 1); }
  const chips = [{ code: 'ALL', name: 'All', count: members.length }, ...labAreas.filter(area => counts.has(area.code)).map(area => ({ ...area, count: counts.get(area.code)! })), { code: 'NONE', name: 'No area', count: counts.get('NONE') ?? 0 }];
  const shownMembers = members.filter(item => (!query.trim() || item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && (chip === 'ALL' || (areaOf(item.id)?.code ?? 'NONE') === chip));
  const activeQuery = !!query.trim() || chip !== 'ALL';
  const everyShownCounted = shownMembers.every(item => isCounted(item.id));
  const noneShownCounted = shownMembers.every(item => !isCounted(item.id));
  const noneCounted = members.every(item => !isCounted(item.id));
  return <>
    {members.some(item => areaOf(item.id)) ? <div className="mt-2 flex flex-wrap gap-2">{chips.map(area => <button key={area.code} type="button" data-area-chip={area.code} aria-pressed={chip === area.code} onClick={() => setChip(area.code)} className={`min-h-9 rounded-full border px-3 text-xs font-bold ${chip === area.code ? 'bg-sf-brand text-white border-sf-brand' : 'border-sf-line text-sf-muted'}`}>{area.name} · {area.count}</button>)}</div> : null}
    <div className="mt-2 flex flex-wrap items-center gap-2" data-group-tools={groupId}>
      {members.length > 8 ? <><label className="sr-only" htmlFor={`find-group-item-${groupId}`}>Find an item in {groupLabel}</label><input id={`find-group-item-${groupId}`} type="search" value={query} onChange={event => setQuery(event.currentTarget.value)} placeholder="Find an item" className="min-h-11 w-full rounded-lg border border-sf-line px-3 text-sm sm:w-64" /></> : null}
      {canEdit ? <><button type="button" disabled={locked || everyShownCounted} onClick={() => setMany(shownMembers.map(item => item.id), true)} className="min-h-11 rounded-lg border border-sf-line px-3 text-sm font-bold text-sf-brand disabled:opacity-50">{activeQuery ? 'Tick all shown' : 'Tick all'}</button><button type="button" disabled={locked || noneShownCounted} onClick={() => setMany(shownMembers.map(item => item.id), false)} className="min-h-11 rounded-lg border border-sf-line px-3 text-sm font-bold text-sf-brand disabled:opacity-50">{activeQuery ? 'Untick all shown' : 'Untick all'}</button></> : null}
    </div>
    {hiddenNote ? <p className="mt-1 text-xs text-sf-muted">{hiddenNote}</p> : null}
    {tools?.(shownMembers)}
    {openItemAreas ? <button type="button" onClick={() => openItemAreas(groupLabel)} className="mt-1 min-h-11 text-left text-sm font-semibold text-sf-brand underline">Change test types in Item areas</button> : null}
    {activeQuery ? <output className="mt-1 block w-full text-xs text-sf-muted">{shownMembers.length || !query.trim() ? `Showing ${shownMembers.length} of ${members.length} items` : `No items match “${query.trim()}”.`}</output> : null}
    <ul aria-label={`Items in ${groupLabel}`} className="mt-2 max-h-80 divide-y divide-sf-line-soft overflow-y-auto">{shownMembers.map(item => {
      const counted = isCounted(item.id); const note = rowNote(item.id); const area = areaOf(item.id);
      return <li key={item.id} className="flex min-h-11 items-start gap-3 py-2"><input type="checkbox" aria-label={`Count ${item.name} for this instrument`} checked={counted} disabled={locked} onChange={event => toggle(item.id, event.currentTarget.checked)} className="mt-0.5 size-5 shrink-0" />
        <span className="min-w-0"><span className={`block break-words text-sm ${counted ? '' : 'text-sf-muted line-through'}`}>{item.name}</span>{note ? <span className="block text-xs text-sf-muted">{note}</span> : area ? <span className="block text-xs text-sf-muted">{area.name}{area.suggested ? ' (suggested)' : ''}</span> : <span className="block text-xs text-sf-muted">No area set</span>}</span></li>;
    })}</ul>
    {noneCounted ? <p className="mt-2 text-xs text-sf-warning">Nothing in {groupLabel} will count for this instrument. To stop counting the whole group, remove the group instead.</p> : null}
  </>;
}

function GroupItemsList({ groupId, groupLabel, members, startFrom, today, canEdit, disabled, targetName, scope, runCommand, countedItem, itemState, addFrom, data }: {
  groupId: string; groupLabel: string; members: ChecklistMember[]; startFrom: string; today: string; canEdit: boolean; disabled: boolean; targetName: string;
  scope: { companyId: string; modelId: string; targetId: string }; runCommand: InstrumentAddCommand; countedItem: (productId: string) => boolean; itemState: Map<string, string>; addFrom: (productId: string) => string;
  data: EconomicsWorkspaceData;
}) {
  const [pending, setPending] = useState<Map<string, boolean>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const batchKey = useRef<string | null>(null);
  const locked = disabled || saving || !canEdit;
  const toggle = (productId: string, desired: boolean) => {
    batchKey.current = null;
    setPending(current => { const next = new Map(current); if (desired === countedItem(productId)) next.delete(productId); else next.set(productId, desired); return next; });
  };
  const setMany = (ids: string[], desired: boolean) => {
    batchKey.current = null;
    setPending(current => { const next = new Map(current); for (const productId of ids) { if (desired === countedItem(productId)) next.delete(productId); else next.set(productId, desired); } return next; });
  };
  const { areaOf } = itemAreaLookup(data, scope.companyId);
  const fromFor = (productId: string, desired: boolean) => desired ? addFrom(productId) : itemState.has(productId) ? today : startFrom;
  const save = async () => {
    if (savingRef.current || !pending.size) return;
    savingRef.current = true; setSaving(true);
    try {
      const items = [...pending].sort((a, b) => a[0].localeCompare(b[0])).map(([productId, desired]) => ({ productId, effect: desired ? 'include' : 'exclude', effectiveFrom: fromFor(productId, desired), effectiveTo: '' }));
      batchKey.current ??= crypto.randomUUID();
      const result = await runCommand('set_mappings', { ...scope, reason: `Ticks changed in ${groupLabel} for ${targetName}`, items }, batchKey.current);
      if (result) { batchKey.current = null; setPending(new Map()); }
    } finally { savingRef.current = false; setSaving(false); }
  };
  return <>
    <ItemChecklist members={members} isCounted={id => pending.get(id) ?? countedItem(id)} setMany={setMany} toggle={toggle} locked={locked} canEdit={canEdit} groupLabel={groupLabel} groupId={groupId} areaOf={areaOf} labAreas={data.labAreas ?? []} rowNote={id => pending.has(id) ? `${pending.get(id) ? 'Will count from' : 'Will stop counting from'} ${displayDate(fromFor(id, pending.get(id)!))}` : null} />
    {pending.size ? <div className="mt-3 flex flex-wrap items-center gap-2" data-group-save={groupId}><span className="text-xs text-sf-muted">{pending.size} {pending.size === 1 ? 'change' : 'changes'} not saved</span>
      <button type="button" disabled={locked || pending.size > 200} onClick={() => void save()} className="min-h-11 rounded-lg bg-sf-brand px-3 text-sm font-bold text-white disabled:opacity-50">Save changes</button>{pending.size > 200 ? <span className="text-xs text-sf-warning">Save up to 200 changes at a time.</span> : null}
      <button type="button" disabled={locked} onClick={() => { batchKey.current = null; setPending(new Map()); }} className="min-h-11 rounded-lg border border-sf-line px-3 text-sm font-bold text-sf-brand disabled:opacity-50">Cancel</button></div> : null}
  </>;
}
function InstrumentItems({ target, data, disabled, onSubmit, runCommand }: { target: EconomicTarget; data: EconomicsWorkspaceData; disabled: boolean; onSubmit: SubmitCommand; runCommand: InstrumentAddCommand }) {
  const today = data.businessDate ?? target.effectiveFrom;
  const catalog = (data.itemGroupCatalogs ?? []).filter(row => row.companyId === target.companyId && row.current).sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0];
  const names = new Map<string, string>();

  catalog?.products.forEach(product => names.set(product.id, product.name));
  const missingIds = [...new Set(data.mappings.filter(row => row.companyId === target.companyId && row.modelId === target.modelId && (!row.targetId || row.targetId === target.id)).map(row => row.productId))].filter(id => !names.has(id)).slice(0, 200);
  const missingProducts = useEconomicProducts({ companyId: target.companyId, productIds: missingIds }, { enabled: missingIds.length > 0 });
  missingProducts.rows.forEach(row => { if (!names.has(row.productId)) names.set(row.productId, row.productName || row.productId); });
  const nameOf = (productId: string) => names.get(productId) ?? productId;
  const groupName = (groupId: string) => catalog?.groups.find(group => group.id === groupId)?.name ?? groupId;
  const groupSize = (groupId: string) => catalog?.groups.find(group => group.id === groupId)?.itemCount;
  const scope = { companyId: target.companyId, modelId: target.modelId, targetId: target.id };
  const groupRules = new Map<string, NonNullable<EconomicsWorkspaceData['itemGroupMappings']>>();
  (data.itemGroupMappings ?? []).filter(row => row.targetId === target.id).forEach(row => groupRules.set(row.groupId, [...(groupRules.get(row.groupId) ?? []), row]));
  const groups = [...groupRules].map(([groupId, rows]) => ({ groupId, rule: latestBy(rows)! })).filter(({ rule }) => rule.effect === 'include' && (!rule.effectiveTo || rule.effectiveTo > today));
  const itemRules = new Map<string, typeof data.mappings>();
  data.mappings.filter(row => row.targetId === target.id).forEach(row => itemRules.set(row.productId, [...(itemRules.get(row.productId) ?? []), row]));
  const itemState = new Map([...itemRules].map(([productId, rows]) => [productId, latestBy(rows)!.effect]));
  const included: ItemRow[] = [...itemState].filter(([, effect]) => effect === 'include').map(([productId]) => ({ productId, name: nameOf(productId) }));
  const removed: ItemRow[] = [...itemState].filter(([, effect]) => effect === 'exclude').map(([productId]) => ({ productId, name: nameOf(productId) }));
  // Use verified Tally group relationships, never a brand-name guess. The parent
  // of SYS 480 is Diasys, so sibling Diasys items qualify, but Sysmex does not.
  const catalogGroups = new Map(catalog?.groups.map(group => [group.id, group]) ?? []);
  const catalogProducts = new Map(catalog?.products.map(product => [product.id, product]) ?? []);
  const families = new Set<string>();
  for (const groupId of [...groups.map(group => group.groupId), ...included.map(item => catalogProducts.get(item.productId)?.groupId)]) {
    if (groupId && catalogGroups.has(groupId)) families.add(catalogGroups.get(groupId)!.parentId ?? groupId);
  }
  const relatedItem = (productId: string) => {
    let groupId = catalogProducts.get(productId)?.groupId;
    const visited = new Set<string>();
    while (groupId && !visited.has(groupId)) {
      if (families.has(groupId)) return true;
      visited.add(groupId); groupId = catalogGroups.get(groupId)?.parentId;
    }
    return false;
  };
  const salesStart = target.salesFrom === undefined ? target.effectiveFrom : target.salesFrom;
  const { refs } = useLineRefs({ companyId: target.companyId, customerSourceId: target.customerSourceId, generation: data.generation }, { enabled: !!data.canManage });
  const suggestedSales = new Map<string, bigint>();
  (data.attributionLines ?? []).filter(line => !line.targetId && line.reason === 'no_verified_compatible_placement' && refs.has(line.sourceLineId) && !itemState.has(line.productId) && relatedItem(line.productId) && salesStart != null && line.date >= salesStart)
    .forEach(line => suggestedSales.set(line.productId, (suggestedSales.get(line.productId) ?? BigInt(0)) + BigInt(line.revenuePaise)));
  const suggested = [...suggestedSales].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0)).map(([productId, sales]) => ({ productId, name: nameOf(productId), sales: sales.toString() }));
  const [itemSearch, setItemSearch] = useState('');
  const searchWords = itemSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = searchWords.length ? [...names].filter(([, name]) => searchWords.every(word => name.toLowerCase().includes(word)))
    .sort((a, b) => Number(relatedItem(b[0])) - Number(relatedItem(a[0])) || a[1].localeCompare(b[1]))
    .map(([productId, name]) => ({ productId, name })) : suggested;
  const shownItems = matches.slice(0, searchWords.length ? 20 : 6);
  const countedItem = (productId: string) => {
    if (itemState.has(productId)) return itemState.get(productId) === 'include';
    let groupId = catalogProducts.get(productId)?.groupId;
    const visited = new Set<string>();
    while (groupId && !visited.has(groupId)) {
      if (groups.some(group => group.groupId === groupId && group.rule.effectiveFrom <= today)) return true;
      visited.add(groupId); groupId = catalogGroups.get(groupId)?.parentId;
    }
    return false;
  };
  const groupMembers = (groupId: string) => catalogGroupMembers(catalog, groupId);
  const addFields = (productId: string) => ({ ...scope, productId, effect: 'include', effectiveFrom: itemState.has(productId) ? today : salesStart ?? '', effectiveTo: '', reason: `Added to ${target.name} from the instrument items list` });
  const canEdit = data.canManage && salesStart !== null;
  return <section aria-label="Instrument items" className="rounded-2xl border border-sf-line-soft bg-white p-4 sm:p-6">
    <h2 className="text-lg font-extrabold">{target.name} · items counted</h2>
    <p className="mt-1 text-sm text-sf-muted">These groups and items count toward this instrument&apos;s sales and GP.</p>
    <ul className="mt-3 divide-y divide-sf-soft">
      {groups.map(({ groupId, rule }) => { const allMembers = groupMembers(groupId); const members = splitItemsByClass(allMembers).reagents; const counted = members.filter(item => countedItem(item.id)).length; return <li key={groupId} className="py-2"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm"><strong>{groupName(groupId)}</strong> · Tally item group{groupSize(groupId) != null ? ` · ${groupSize(groupId)} items` : ''}</span>{canEdit && catalog ? <ItemCommand action="set_item_group_mapping" label="Remove group" disabled={disabled} onSubmit={onSubmit} fields={{ ...scope, groupId, expectedCatalogId: catalog.id, effect: 'exclude', effectiveFrom: today, effectiveTo: '', reason: `Removed group from ${target.name}` }} /> : null}{rule.effectiveFrom > today ? <span className="text-xs text-sf-muted">from {displayDate(rule.effectiveFrom)}</span> : null}</div>
        {allMembers.length ? <details className="mt-2 rounded-xl bg-sf-soft p-3" data-group-items={groupId}><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Items in this group · {counted} of {members.length} counted</summary>
          <p className="mt-1 text-xs text-sf-muted">Untick an item that belongs to another machine. Unticking removes it from {displayDate(rule.effectiveFrom)}, when this group started counting; ticking it back counts it from today. Tick or untick items, then Save changes.</p>
          <GroupItemsList data={data} groupId={groupId} groupLabel={groupName(groupId)} members={allMembers} startFrom={rule.effectiveFrom} today={today} canEdit={!!canEdit} disabled={disabled} targetName={target.name} scope={scope} runCommand={runCommand} countedItem={countedItem} itemState={itemState} addFrom={productId => addFields(productId).effectiveFrom} />
        </details> : null}</li>; })}
      {included.map(item => <li key={item.productId} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="text-sm"><strong>{item.name}</strong> · single item</span>{canEdit ? <ItemCommand action="set_mapping" label="Remove" disabled={disabled} onSubmit={onSubmit} fields={{ ...scope, productId: item.productId, effect: 'exclude', effectiveFrom: today, effectiveTo: '', reason: `Removed from ${target.name} from the instrument items list` }} /> : null}</li>)}
      {!groups.length && !included.length ? <li className="py-2 text-sm text-sf-muted">No items are counted yet.</li> : null}
    </ul>
    {removed.length ? <details className="mt-3 rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Removed items ({removed.length})</summary><ul className="mt-2 divide-y divide-sf-line-soft">{removed.map(item => <li key={item.productId} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="text-sm">{item.name}</span>{canEdit ? <ItemCommand action="set_mapping" label="Add back" disabled={disabled} onSubmit={onSubmit} fields={addFields(item.productId)} /> : null}</li>)}</ul></details> : null}
    {canEdit ? <>
      <div className="mt-4">
        <label className="grid gap-1 text-sm font-bold">Search all Tally items<input type="search" value={itemSearch} onChange={event => setItemSearch(event.target.value)} placeholder="Type an item name…" className="min-h-11 w-full rounded-xl border border-sf-line bg-white px-3 text-sm font-normal" /></label>
        <p className="mt-1 text-xs text-sf-muted">{names.size} items across all groups · Adding counts from {salesStart ? displayDate(salesStart) : 'the instrument sale date'}; adding back counts from today.</p>
        <output className="mt-3 block text-xs font-semibold text-sf-muted">{searchWords.length ? `${matches.length} matching items${matches.length > shownItems.length ? ' · Showing 20; type more to narrow the list' : ''}` : shownItems.length ? 'Suggested related items' : 'Type a name to find any Tally item.'}</output>
        {searchWords.length && !matches.length ? <p className="mt-2 text-sm text-sf-muted">No matching items. Try another name.</p> : null}
        <ul aria-label="Items to add" className="mt-2 max-h-80 overflow-y-auto divide-y divide-sf-soft">{shownItems.map(item => <li key={item.productId} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 text-sm"><strong className="break-words font-medium">{item.name}</strong>{catalogProducts.get(item.productId)?.groupId ? <span className="block text-xs text-sf-muted">{groupName(catalogProducts.get(item.productId)!.groupId!)}</span> : null}</span>{countedItem(item.productId) ? <span className="shrink-0 text-xs font-semibold text-sf-success inline-flex items-center gap-1"><CircleCheck size={12} aria-hidden="true" className="shrink-0" />Already counted</span> : <ItemCommand action="set_mapping" label={itemState.get(item.productId) === 'exclude' ? 'Add back' : 'Add'} tone="primary" disabled={disabled} onSubmit={onSubmit} fields={addFields(item.productId)} />}</li>)}</ul>
      </div>
    </> : null}
  </section>;
}

function missingPurchaseReason(sale: NonNullable<EconomicsWorkspaceData['sourceLines']>[number], lines: NonNullable<EconomicsWorkspaceData['sourceLines']>): string {
  // A batch mismatch falls back to FIFO across batches, so reasons consider every batch.
  switch (purchaseMatchKind({ ...sale, batchId: null }, lines)) {
    case 'none': return 'No Tally purchase of this item on or before the sale date. Import the purchase or check the item.';
    case 'short_quantity': return 'Tally purchases of this item are less than the quantity sold.';
    default: return 'Earlier sales already used the available purchase stock.';
  }
}
import { importProblemText } from '@/lib/import-problem-text';
export { importProblemText };
export function ImportProblemItem({ row }: { row: EconomicException }) {
  const labels: Record<string, string> = { Sales: 'Sales invoice', 'GST SALE': 'Sales invoice', Purchase: 'Purchase invoice', 'Credit Note': 'Credit note' };
  const type = row.voucherType ? labels[row.voucherType] ?? row.voucherType : 'Tally document';
  const heading = row.voucherNumber ? `${type} ${row.voucherNumber}` : 'Tally document';
  const date = row.voucherDate?.trim() ? displayDate(row.voucherDate) : 'Date unavailable';
  return <li className="min-w-0 break-words py-3">
    <p className="flex items-center gap-1.5 font-semibold text-sf-warning"><TriangleAlert size={18} aria-hidden="true" className="shrink-0" /><span className="min-w-0 break-words">{heading} · {date}</span></p>
    <p className="mt-1 text-sm text-sf-body">{importProblemText(row.detail ?? row.reason)}</p>
    <p className="mt-1 text-xs text-sf-muted" title={row.sourceId}>Tally reference …{row.sourceId.slice(-8)}</p>
  </li>;
}
function TodoPanel({ data, onAccountsReview }: { data: EconomicsWorkspaceData; onAccountsReview?: () => void }) {
  const { review, lines, loading, error, retry } = useCostReview({ enabled: true, generation: data.generation });
  const sales = costVerificationSaleLines(lines, data.attributionLines ?? []);
  const imports = useEconomicPage('/api/instrument-economics/exceptions?status=import_rejected', 1, normalizeEconomicExceptions, true, data.generation);
  const problemCount = imports.total ?? 0;
  return <div className="space-y-4">
    <section aria-label="Sales without purchase cost" className="rounded-2xl border border-sf-line-soft bg-white p-4 sm:p-6">
      <h2 className="text-lg font-extrabold">Sales without a matching Tally purchase ({loading ? '…' : sales.length})</h2>
      {review && review.salesTotal > review.sales.length ? <p className="mt-1 text-sm text-sf-muted">Showing the first {review.sales.length} of {review.salesTotal}.</p> : null}
      <p className="mt-1 text-sm text-sf-muted">Purchase cost is taken from Tally automatically. Fix these in Tally, then sync; the cost fills in by itself.</p>
      {loading ? <p className="mt-3 text-sm">Loading sales…</p> : error ? <div role="alert" className="mt-3 text-sm"><p>Could not load sales.</p><button type="button" onClick={retry} className="mt-2 min-h-11 rounded-lg border border-sf-line px-4 font-semibold">Retry</button></div> : sales.length ? <ul className="mt-3 divide-y divide-sf-soft">{sales.map(sale => <li key={sale.id} className="break-words py-3"><p className="font-bold">{sale.productName || sale.productId} · {plainQuantity(sale.quantity)} {sale.unit} · {money(sale.netSalesPaise)}</p><p className="mt-1 text-xs text-sf-muted">{displayDate(sale.date)} · Tally {sale.voucherNumber?.trim() || sale.voucherId} line {sale.lineKey}{sale.batchId ? ` · batch ${sale.batchId}` : ''}</p><p className="mt-1 text-sm text-sf-warning inline-flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" className="shrink-0" />{missingPurchaseReason(sale, lines)}</p></li>)}</ul>
        : <p className="mt-3 text-sm text-sf-success inline-flex items-center gap-1"><CircleCheck size={14} aria-hidden="true" className="shrink-0" />Nothing to fix. Every counted sale has a Tally purchase cost.</p>}
    </section>
    <PageStatus page={imports} />
    {problemCount && onAccountsReview ? <button type="button" aria-label={`Accounts review (${problemCount})`} onClick={onAccountsReview} className="min-h-11 w-full rounded-xl border border-sf-line bg-white p-4 text-left text-sm font-bold text-sf-brand">Accounts review ({problemCount})<span className="mt-1 block text-xs font-normal text-sf-muted">Other Tally documents across customers. Review separately from instrument sales.</span></button> : null}
  </div>;
}

export function AccountsDocumentReview({ data }: { data: EconomicsWorkspaceData }) {
  const imports = useEconomicPage('/api/instrument-economics/exceptions?status=import_rejected', 200, normalizeEconomicExceptions, true, data.generation);
  const problems = [...imports.rows].sort((a, b) => (b.voucherDate ?? b.date).localeCompare(a.voucherDate ?? a.date));
  return (<section aria-label="Tally import problems" className="rounded-2xl border border-sf-line-soft bg-white p-4 sm:p-6">
      <h2 className="text-lg font-extrabold">Accounts review</h2>
      <h3 className="mt-2 text-base font-bold">Tally documents needing review ({typeof imports.total === 'number' ? imports.total : '…'})</h3>
      <PageStatus page={imports} />
      {problems.length ? <>
        <p className="mt-1 text-sm text-sf-muted">Accounts needs to review these documents before their amounts can be used. This covers imported Tally data across instruments.</p>
        <details className="mt-3 rounded-xl bg-sf-soft p-3">
          <summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Show document details ({imports.total})</summary>
          <ul className="mt-2 max-h-80 divide-y divide-sf-soft overflow-y-auto">{problems.map((row, index) => <ImportProblemItem key={`${row.sourceId}-${index}`} row={row} />)}</ul>
        </details>
      </>
        : imports.total === 0 ? <p className="mt-3 text-sm text-sf-success inline-flex items-center gap-1"><CircleCheck size={14} aria-hidden="true" className="shrink-0" />No import problems.</p> : null}
      {imports.rows.length < (imports.total ?? 0) ? <button type="button" disabled={imports.loading} onClick={imports.more} className="min-h-11 rounded-lg border border-sf-line px-4 text-sm font-bold">Show more</button> : null}
    </section>);
}


export function SetupAddGroup({ data, disabled, runCommand, onSuccess, defaultTargetId = '' }: { data: EconomicsWorkspaceData; disabled: boolean; runCommand: InstrumentAddCommand; onSuccess: () => void; defaultTargetId?: string }) {
  const formId = useId();
  const placements = data.targets.filter(row => row.kind === 'placement').sort((a, b) => a.name.localeCompare(b.name) || a.customerName.localeCompare(b.customerName));
  const [targetId, setTargetId] = useState(defaultTargetId);
  const target = placements.find(row => row.id === targetId);
  const catalog = target ? (data.itemGroupCatalogs ?? []).filter(row => row.companyId === target.companyId && row.current).sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0] : undefined;
  const [groupId, setGroupId] = useState('');
  const [testArea, setTestArea] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(() => { const row = placements.find(row => row.id === defaultTargetId); return row ? row.salesFrom ?? row.effectiveFrom : ''; });
  const [ticks, setTicks] = useState<Map<string, boolean>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const batchKey = useRef<string | null>(null);
  const group = catalog?.groups.find(row => row.id === groupId);
  const allMembers = catalogGroupMembers(catalog, groupId);
  const { reagents: members, instruments: hiddenInstruments, parts: hiddenParts } = splitItemsByClass(allMembers);
  const { areaOf } = itemAreaLookup(data, target?.companyId ?? '');
  // Unassigned items need an explicit tick when a test area is selected.
  const isCounted = (id: string) => ticks.get(id) ?? (!testArea || areaOf(id)?.code === testArea);
  const unticked = [...members.filter(item => !isCounted(item.id)), ...hiddenInstruments, ...hiddenParts].map(item => item.id).sort();
  const counted = members.filter(item => isCounted(item.id)).length;
  const otherArea = members.filter(item => !isCounted(item.id) && !!areaOf(item.id)).length;
  const hiddenCount = hiddenInstruments.length + hiddenParts.length;
  const areaName = (data.labAreas ?? []).find(area => area.code === testArea)?.name;
  const locked = disabled || saving;
  const reset = () => { setTicks(new Map()); batchKey.current = null; };
  const setMany = (ids: string[], desired: boolean) => {
    batchKey.current = null;
    setTicks(current => { const next = new Map(current); for (const id of ids) next.set(id, desired); return next; });
  };
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked || savingRef.current || !target || !group || !catalog || !counted || unticked.length > 200) return;
    savingRef.current = true; setSaving(true);
    try {
      batchKey.current ??= crypto.randomUUID();
      const result = await runCommand('set_mappings', {
        companyId: target.companyId, modelId: target.modelId, targetId: target.id, reason: `Added ${group.name} to ${target.name}`,
        group: { groupId, expectedCatalogId: catalog.id, effectiveFrom, effectiveTo: '' },
        items: unticked.map(productId => ({ productId, effect: 'exclude', effectiveFrom, effectiveTo: '' })),
      }, batchKey.current);
      if (result) { batchKey.current = null; onSuccess(); }
    } finally { savingRef.current = false; setSaving(false); }
  };
  const inputStyle = 'min-h-11 w-full min-w-0 rounded-lg border border-sf-line bg-white px-3 text-sm font-normal';
  return <form aria-label="Add group for an instrument" onSubmit={event => void submit(event)} className="mt-3 grid min-w-0 gap-3">
    <div className="grid min-w-0 gap-1"><label htmlFor={`${formId}-placement`} className="text-sm font-bold">Instrument placement</label><select id={`${formId}-placement`} required value={targetId} disabled={locked} onChange={event => { const next = placements.find(row => row.id === event.currentTarget.value); setTargetId(event.currentTarget.value); setGroupId(''); setEffectiveFrom(next ? next.salesFrom ?? next.effectiveFrom : ''); reset(); }} className={inputStyle}><option value="">Select an instrument…</option>{placements.map(row => <option key={row.id} value={row.id}>{row.name} · {row.customerName}</option>)}</select></div>
    <div className="grid min-w-0 gap-1"><label htmlFor={`${formId}-area`} className="text-sm font-bold">This instrument tests</label><select id={`${formId}-area`} value={testArea} disabled={locked} onChange={event => { setTestArea(event.currentTarget.value); reset(); }} className={inputStyle}><option value="">All areas</option>{(data.labAreas ?? []).map(area => <option key={area.code} value={area.code}>{area.name}</option>)}</select></div>
    <div className="grid min-w-0 gap-1"><label htmlFor={`${formId}-group`} className="text-sm font-bold">Tally item group</label><select id={`${formId}-group`} required value={groupId} disabled={locked || !catalog} onChange={event => { setGroupId(event.currentTarget.value); reset(); }} className={inputStyle}><option value="">{!target ? 'Select an instrument first' : catalog ? 'Select an item group…' : 'No current item group catalog'}</option>{[...(catalog?.groups ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map(row => <option key={row.id} value={row.id}>{row.name} · {row.itemCount} items</option>)}</select></div>
    <div className="grid min-w-0 gap-1"><label htmlFor={`${formId}-date`} className="text-sm font-bold">Counts from</label><input id={`${formId}-date`} type="date" required value={effectiveFrom} disabled={locked} onChange={event => { setEffectiveFrom(event.currentTarget.value); batchKey.current = null; }} className={inputStyle} /></div>
    {group ? <details open className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Check items ({members.length})</summary>
      <ItemChecklist key={`${targetId}:${groupId}`} members={allMembers} isCounted={isCounted} setMany={setMany} toggle={(id, desired) => setMany([id], desired)} locked={locked} canEdit={data.canManage} groupLabel={group.name} groupId={`setup-${targetId}-${groupId}`} areaOf={areaOf} labAreas={data.labAreas ?? []} rowNote={id => testArea && areaOf(id) && areaOf(id)?.code !== testArea ? `Other area: ${areaOf(id)!.name}` : null} />
    </details> : null}
    {group ? <p className="text-sm text-sf-body">{testArea
      ? `Counts ${counted} of ${allMembers.length} items: ${areaName ?? 'Selected area'} reagents. Other areas and unassigned items need an explicit tick. Leaves out ${otherArea} other-area ${otherArea === 1 ? 'item' : 'items'} and ${hiddenCount} instruments and parts.`
      : `Counts ${counted} of ${allMembers.length} items: all reagents. Leaves out ${hiddenCount} instruments and parts.`}</p> : null}
    {group && !counted ? <p className="text-xs text-sf-warning">Tick at least one item, or don&apos;t add this group.</p> : null}
    {unticked.length > 200 ? <p className="text-xs text-sf-warning">Save up to 200 exclusions at a time.</p> : null}
    <button disabled={!target || !group || locked || !counted || unticked.length > 200} className="min-h-11 w-full rounded-lg bg-sf-brand px-3 text-sm font-bold text-white disabled:opacity-50 sm:w-auto sm:justify-self-start">{group ? `Add ${counted} items from ${group.name}` : 'Add items from a group'}</button>
  </form>;
}


function useInstrumentDetailAction(action: () => Promise<boolean>) {
  const pending = useRef(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async () => {
    if (pending.current) return;
    pending.current = true;
    setWaiting(true);
    try { setFailed(!await action()); }
    catch { setFailed(true); }
    finally { pending.current = false; setWaiting(false); }
  };
  return { run, waiting, failed, pending };
}
function InstrumentDetailFailure({ action }: { action: ReturnType<typeof useInstrumentDetailAction> }) {
  return <div role="alert" className="mt-2 text-sm text-sf-danger">Couldn&apos;t load the instrument details. <button type="button" aria-label="Retry loading instrument details" disabled={action.waiting} aria-busy={action.waiting} onClick={action.run} className="min-h-11 rounded-lg border border-sf-line px-3 font-bold">Retry{action.waiting ? <span className="ml-2 text-xs">Loading…</span> : null}</button></div>;
}


function reagentCount(target: EconomicTarget, data: EconomicsWorkspaceData) {
  const today = data.businessDate ?? target.effectiveFrom;
  const countRules = <T extends { companyId: string; modelId: string; targetId: string | null; effect: string; effectiveFrom: string; effectiveTo: string | null }>(rules: T[], identity: (row: T) => string) => {
    const current = new Map<string, T>();
    for (const row of rules) {
      if (row.companyId !== target.companyId || row.modelId !== target.modelId || (row.targetId !== null && row.targetId !== target.id) || row.effectiveFrom > today || (row.effectiveTo && row.effectiveTo <= today)) continue;
      const key = identity(row);
      const previous = current.get(key);
      if (!previous || (row.targetId === target.id && previous.targetId === null) || (row.targetId === previous.targetId && row.effectiveFrom > previous.effectiveFrom)) current.set(key, row);
    }
    return [...current.values()].filter(row => row.effect === 'include').length;
  };
  return countRules(data.mappings, row => row.productId) + countRules(data.itemGroupMappings ?? [], row => row.groupId);
}
function hasReagents(target: EconomicTarget, data: EconomicsWorkspaceData) {
  return reagentCount(target, data) > 0;
}
function RowReagents({ target, data, disabled, busy, onSubmit, runCommand }: { target: EconomicTarget; data: EconomicsWorkspaceData; disabled: boolean; busy: boolean; onSubmit: SubmitCommand; runCommand: InstrumentAddCommand }) {
  const [adding, setAdding] = useState<'group' | 'item' | 'options' | null>(null);
  return <section aria-label="Reagents" className="space-y-2">
    {target.kind === 'placement' && !target.pooledIn ? <InstrumentItems target={target} data={data} disabled={disabled} onSubmit={onSubmit} runCommand={runCommand} /> : <ItemGroupMappingSummary target={target} data={data} />}
    {data.canManage && target.kind === 'placement' ? <>
      <details open={adding === 'group'} onToggle={event => { if (event.currentTarget.open) setAdding('group'); else setAdding(value => value === 'group' ? null : value); }}><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Add a Tally item group</summary>{adding === 'group' ? <SetupAddGroup key={target.id} defaultTargetId={target.id} data={data} disabled={disabled} runCommand={runCommand} onSuccess={() => setAdding(null)} /> : null}</details>
      <details open={adding === 'item'} onToggle={event => { if (event.currentTarget.open) setAdding('item'); else setAdding(value => value === 'item' ? null : value); }}><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Add a single item</summary>{adding === 'item' ? <CommandForm action="set_mapping" data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} defaultTargetId={target.id} simpleMapping label="Add item" /> : null}</details>
      <details open={adding === 'options'} onToggle={event => { if (event.currentTarget.open) setAdding('options'); else setAdding(value => value === 'options' ? null : value); }}><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Group dates, exclusion or note</summary>{adding === 'options' ? <CommandForm action="set_item_group_mapping" data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} defaultTargetId={target.id} /> : null}</details>
    </> : null}
  </section>;
}
export function MonthlyGpTrend({ target }: { target: EconomicTarget }) {
  const months = (target.monthlyGp ?? []).slice(-6);
  if (!months.length) return <span className="text-sf-body">No data yet</span>;
  const bars = monthlyGpBars(months);
  return <figure aria-label={months.map(row => `${row.month}: ${compactMoney(row.gpPaise)}${row.complete ? '' : ' (incomplete)'}`).join('; ')} className="flex h-9 items-end gap-1">{months.map((row, index) => {
    const bar = bars[index];
    return <span key={row.month} title={`${row.month}: ${compactMoney(row.gpPaise)}`} className={`w-3 rounded-t ${bar.tone === 'loss' ? 'bg-sf-danger' : bar.tone === 'fell' ? 'bg-sf-warning' : 'bg-sf-success'} ${row.complete ? '' : 'opacity-50'}`} style={{ height: `${bar.height}%` }} />;
  })}</figure>;
}
function InstrumentRow({ target, data, coveredByLabSurplus, expanded, onToggle, disabled, busy, figuresUpdating, onSubmit, runCommand }: { target: EconomicTarget; data: EconomicsWorkspaceData; expanded: boolean; onToggle: () => Promise<boolean>; disabled: boolean; busy: boolean; figuresUpdating: boolean; onSubmit: SubmitCommand; runCommand: InstrumentAddCommand; coveredByLabSurplus: boolean }) {
  const [section, setSection] = useState('details');
  const [command, setCommand] = useState<EconomicAction>('record_capital');
  const requestedSection = useRef('details');
  const action = useInstrumentDetailAction(async () => {
    if (!expanded && !await onToggle()) return false;
    setSection(requestedSection.current);
    return true;
  });
  const open = (name: string) => { if (action.pending.current) return Promise.resolve(); requestedSection.current = name; return action.run(); };
  const pending = target.approval === 'proposed';
  const position = instrumentRecovery(target);
  const investment = position.investment.toString();
  const recovered = position.recovered.toString();
  const percent = recoveryPercent(recovered, investment) ?? 0;
  const surplus = target.approval === 'approved' && !target.pooledIn ? recoverySurplusPaise(target.capitalPaise, target.recoveryPaise) : null;
  const changing = target.health === 'data_incomplete' || surplusNeedsConfirmation(target);
  const star = changing ? '*' : '';
  const payback = instrumentPayback(target, data.businessDate, data.policy);
  const paybackTone = { success: 'text-sf-success', ink: 'text-sf-ink', warning: 'text-sf-warning', danger: 'text-sf-danger' }[payback.tone];
  const instrumentName = target.name.endsWith(` · ${target.customerName}`) ? target.name.slice(0, -(` · ${target.customerName}`).length) : target.name.startsWith(`${target.customerName} · `) ? target.name.slice(target.customerName.length + 3) : target.name;
  const count = reagentCount(target, data);
  const lifetime = target.reagentLifetime ?? (data.attributionLines ? reagentLifetime(target.id, data.attributionLines) : undefined);
  const partialGp = !pending && (target.missingCostLines > 0 || (lifetime?.missingCostLines ?? 0) > 0);
  const gpLead = <ReagentGpLead target={target} lifetime={lifetime} period={reportingPeriodLabel(data.reportingFrom, data.reportingTo)} />;
  const button = 'min-h-11 rounded-lg border border-sf-line-strong px-3 text-xs font-medium disabled:opacity-50';
  const cell = 'min-w-0 px-3 py-4 align-middle';
  return <>
    <tr id={'economics-instrument-' + target.id} data-instrument-row={target.id} onClick={event => { if (!(event.target as HTMLElement).closest('button, a, input, select')) void open('details'); }} className="grid grid-cols-2 gap-x-2 border-b border-sf-line-soft bg-white max-lg:mb-3 max-lg:rounded-xl max-lg:border max-lg:border-sf-line max-lg:p-2 lg:table-row">
      <td className={cell + ' max-lg:col-span-2 max-lg:pb-0 lg:w-[25%]'}><button type="button" aria-expanded={expanded} aria-busy={action.waiting} disabled={action.waiting} onClick={() => expanded ? onToggle() : open('details')} className="min-h-11 w-full break-words text-left"><span className="block text-sf-ink">{target.customerName}</span><span className="text-sf-body">{instrumentName}</span>{action.waiting ? <span className="ml-1">Loading…</span> : null}</button>{pending && data.canApprove ? <button type="button" disabled={disabled || action.waiting || figuresUpdating} onClick={() => open('approval')} className={button}>Approve</button> : null}</td>
      <td className={cell + ' max-lg:col-span-2'}><span className="block text-sf-body lg:hidden">Recovered</span><span>{target.pooledIn ? 'Pooled' : <>{compactMoney(recovered)} of {compactMoney(investment)}{star}</>}</span>{!target.pooledIn ? <><progress aria-label="Recovery progress" max={100} value={percent} className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-sf-soft [&::-webkit-progress-bar]:bg-sf-soft [&::-webkit-progress-value]:bg-sf-accent [&::-moz-progress-bar]:bg-sf-accent" /><span className="mt-1 block text-sf-body">{percent}%</span></> : null}</td>
      <td className={cell + (surplus ? ' text-sf-success' : ' text-sf-ink')}><span className="block text-sf-body lg:hidden">To recover</span>{surplus ? <>Surplus {compactMoney(surplus)}{star}</> : <>{compactMoney(target.outstandingPaise)}{star}</>}{coveredByLabSurplus ? <span className="mt-1 block text-xs text-sf-muted">Covered by lab surplus</span> : null}</td>
      <td className={cell + ' max-lg:order-2'}><span className="mb-1 block text-sf-body lg:hidden">6 months</span><MonthlyGpTrend target={target} /></td>
      <td className={cell + ' max-lg:order-3'}><span className="block text-sf-body lg:hidden">Last month</span>{reagentAmount(target, target.knownGpPaise).replace(/\.00$/, '')}{!pending ? star : ''}</td>
      <td className={cell + ' ' + paybackTone}><span className="block text-sf-body lg:hidden">Payback by</span><span>{payback.label}{payback.starred ? '*' : ''}</span>{payback.detail ? <span className="mt-1 block">{payback.detail}</span> : null}</td>
    </tr>
    {action.failed ? <tr className="block lg:table-row"><td colSpan={6}><InstrumentDetailFailure action={action} /></td></tr> : null}
    {expanded ? <tr className="block lg:table-row"><td colSpan={6} className="block min-w-0 border border-sf-line-strong bg-white p-2 lg:table-cell">
      <section aria-label="Selected target details" className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
        <div className="rounded-lg border border-sf-line-strong p-2">
        <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{target.name}</h2>{target.kind === 'placement' ? <button type="button" disabled={action.waiting} aria-expanded={section === 'reagents'} onClick={() => open('reagents')} className={button}>{hasReagents(target, data) ? 'Reagents ' + count : data.canManage ? 'Add reagents' : 'Reagents'}</button> : null}{data.canManage ? <button type="button" disabled={action.waiting} onClick={() => open('more')} className={button}>More</button> : null}<button type="button" onClick={() => void onToggle()} className={button}>Close details</button></div>
        <p className="text-sf-muted">{target.customerName} · {target.siteId} · Since {displayDate(target.effectiveFrom)}{target.instrumentSerialNumber ? ' · Instrument SN ' + target.instrumentSerialNumber : ''}{target.instrumentMovedFrom ? ' · previously at ' + target.instrumentMovedFrom : ''}</p>
        {target.health === 'data_incomplete' ? <p className="text-sf-warning">{target.missingCostLines > 0 ? `${target.missingCostLines} ${target.missingCostLines === 1 ? 'sale needs' : 'sales need'} a purchase cost · Confirm missing purchase cost below.` : target.capitalEvidenceCurrent === false || target.instrumentBillingCurrent === false ? 'Investment evidence needs review · Check History below.' : 'Waiting for Tally data · Sync Tally and refresh.'}</p> : null}
        <p>Balance <strong>{compactMoney(target.outstandingPaise)}</strong></p>
        {partialGp ? gpLead : null}
        </div>
        {pending && (section === 'details' || section === 'approval') ? <ProposedTargetReview target={target} data={data} disabled={disabled} figuresUpdating={figuresUpdating} onSubmit={event => void onSubmit(event, 'approve_target')} /> : null}
        {section === 'billing' && data.canManage ? <CommandForm action="link_instrument_billing" data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} defaultTargetId={target.id} label="Link billing" /> : null}
        {section === 'more' && data.canManage ? <section aria-label="Instrument commands">
          {target.kind === 'placement' && !data.instrumentBillings?.some(row => row.target_id === target.id && row.current) && !Number(target.instrumentBillingPaise ?? '0') ? <button type="button" disabled={disabled || action.waiting} onClick={() => open('billing')} className={button}>Link invoice</button> : null}
          <label className="grid gap-1 lg:w-fit">Action<select aria-label="Action" disabled={disabled} value={command} onChange={event => setCommand(event.target.value as EconomicAction)} className="min-h-11 w-full rounded border border-sf-line lg:min-h-9 lg:w-auto"><EconomicActionOptions data={data} instrument /></select></label>
          <CommandForm key={command} action={command} data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} defaultTargetId={target.id} />
        </section> : null}
        <details className="rounded-lg border border-sf-line-strong px-2" open={section === 'reagents'} onToggle={event => { if (event.currentTarget.open) setSection('reagents'); else setSection(value => value === 'reagents' ? 'details' : value); }}><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Reagents</summary>{section === 'reagents' ? <RowReagents target={target} data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} runCommand={runCommand} /> : null}</details>
        {target.capitalEvidenceCurrent === false ? <p role="alert" className="text-sf-warning">Tally acquisition evidence has changed. Historical capital is retained; approval and payback forecast require review.</p> : null}
        {target.instrumentBillingCurrent === false ? <p role="alert" className="text-sf-warning">Instrument selling invoice evidence is missing or incompatible. Upfront recovery and investment need review.</p> : null}
        {target.missingCostLines > 0 && data.canManage ? <details className="rounded-lg border border-sf-line-strong px-2" open={section === 'cost'} onToggle={event => { if (event.currentTarget.open) setSection('cost'); else setSection(value => value === 'cost' ? 'details' : value); }}><summary className="min-h-11 cursor-pointer py-3 text-sf-warning">Confirm missing purchase cost</summary>{section === 'cost' ? <CommandForm action="verify_cost" data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} /> : null}</details> : null}
        <details className="rounded-lg border border-sf-line-strong px-2"><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Full financial breakdown</summary><CumulativeFinancialBreakdown target={target} /></details>
        <details className="rounded-lg border border-sf-line-strong px-2"><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Planning and payback</summary><section><h2 className="sr-only">Planning and payback</h2><PaybackTimeline target={target} policyWindowMonths={data.policy.forecastWindowMonths} businessDate={data.businessDate} /><EconomicTargetAdvancedDetails target={target} /></section></details>
        <details className="rounded-lg border border-sf-line-strong px-2"><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">Sales &amp; items</summary>{!partialGp ? gpLead : null}<ReagentSalesList target={target} data={data} /><ItemGpBreakdown target={target} reportingFrom={data.reportingFrom} reportingTo={data.reportingTo} /><AttributionDrilldown targetId={target.id} lines={data.attributionLines ?? []} /></details>
        <EvidenceHistory data={{ ...data, instrumentBillings: data.instrumentBillings?.filter(row => row.target_id === target.id), groupMemberships: data.groupMemberships?.filter(row => row.groupId === target.id || row.placementId === target.id), observations: data.observations?.filter(row => (row.target_id ?? row.targetId) === target.id), ledger: data.ledger?.filter(row => (row.target_id ?? row.targetId) === target.id), expectationHistory: data.expectationHistory?.filter(row => (row.target_id ?? row.targetId) === target.id), acquisitionReviews: data.acquisitionReviews?.filter(row => row.target_id === target.id) }} />
      </section>
    </td></tr> : null}
  </>;
}
function AddInstrumentFlow({ data, disabled, busy, onSubmit, runCommand, onRefresh, onDone, savedEntity }: { savedEntity: SavedInstrumentEntity | null; data: EconomicsWorkspaceData; disabled: boolean; busy: boolean; onSubmit: SubmitCommand; runCommand: InstrumentAddCommand; onRefresh: () => Promise<unknown>; onDone: (id: string) => Promise<void> }) {
  const [historical, setHistorical] = useState(false);
  const [step, setStep] = useState(1);
  const [targetId, setTargetId] = useState('');
  const [installationId, setInstallationId] = useState('');
  const [awaiting, setAwaiting] = useState<EconomicAction | null>(null);
  const [observedReceipt, setObservedReceipt] = useState(savedEntity?.key);
  if (savedEntity && savedEntity.key !== observedReceipt) {
    setObservedReceipt(savedEntity.key);
    if (savedEntity.action === awaiting) {
      setAwaiting(null);
      if (savedEntity.action === 'register_historical_instrument') { setInstallationId(savedEntity.id); setStep(2); }
      if (savedEntity.action === 'create_target') { setTargetId(savedEntity.id); setStep(4); }
    }
  }
  const unusedInstallations = data.installations.filter(row => !data.targets.some(target => target.installationId === row.id && !target.effectiveTo));
  const registered = data.installations.find(row => row.id === installationId);
  const target = data.targets.find(row => row.id === targetId);
  const saveHistorical: SubmitCommand = async (event, action) => { setAwaiting(action); return onSubmit(event, action); };
  const reagentsFor = (target: EconomicTarget | undefined) => target ? <><RowReagents target={target} data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} runCommand={runCommand} /><button type="button" disabled={disabled} onClick={() => void onDone(target.id)} className="min-h-11 rounded bg-sf-brand px-4 text-white">Done</button></> : <p>Save the instrument purchase first.</p>;
  return <section aria-label="Add instrument flow" className="min-w-0 space-y-2">
    <div className="grid grid-cols-2 gap-2"><button type="button" aria-pressed={!historical} disabled={disabled} onClick={() => { setAwaiting(null); setHistorical(false); }} className={`min-h-11 rounded-lg border px-3 text-sm ${!historical ? 'border-sf-brand bg-sf-soft font-semibold' : 'border-sf-line-strong bg-white'}`}>Choose machine</button><button type="button" aria-pressed={historical} disabled={disabled} onClick={() => { setAwaiting(null); setHistorical(true); }} className={`min-h-11 rounded-lg border px-3 text-sm ${historical ? 'border-sf-brand bg-sf-soft font-semibold' : 'border-sf-line-strong bg-white'}`}>Installed earlier</button></div>
    {!historical ? <InstrumentAdd data={data} disabled={disabled} runCommand={runCommand} onRefresh={onRefresh} renderReagents={id => reagentsFor(data.targets.find(row => row.id === id))} /> : <>
      <button type="button" aria-expanded={step === 1} onClick={() => setStep(1)} className={`min-h-11 w-full rounded-lg border bg-white px-3 text-left font-semibold disabled:text-sf-muted ${step === 1 ? 'border-sf-brand' : 'border-sf-line-strong'}`}>1. Choose the machine{registered ? ' · ' + registered.name : ''}</button>
      {step === 1 ? <>
        {unusedInstallations.length ? <label className="grid gap-1">Already listed in installed equipment<select aria-label="Choose installed machine" value="" disabled={disabled} onChange={event => { setInstallationId(event.currentTarget.value); setStep(2); }} className="min-h-11 min-w-0 rounded border border-sf-line px-2"><option value="" disabled>Choose a machine…</option>{unusedInstallations.map(row => <option key={row.id} value={row.id}>{row.name} · {row.serialNumber} · {row.customerName}</option>)}</select></label> : <p className="text-sm text-sf-muted">Every listed machine is already added. Find its invoice below, or use Choose machine for a purchase.</p>}
        <CommandForm action="register_historical_instrument" data={data} disabled={disabled} busy={busy} onSubmit={saveHistorical} label="Confirm installed instrument" />
      </> : null}
      {step === 2 ? <CommandForm key={installationId} defaultInstallationId={installationId} action="create_target" data={data} disabled={disabled} busy={busy} onSubmit={saveHistorical} label="Save purchase" linearAcquisition /> : null}
      {step === 4 && target ? <><p>2. Lab / site · {target.customerName} / {target.siteId}</p><p>3. Purchase · Saved</p>{data.canManage ? <details><summary className="min-h-11 cursor-pointer py-3">Link customer invoice</summary><CommandForm action="link_instrument_billing" data={data} disabled={disabled} busy={busy} onSubmit={onSubmit} defaultTargetId={target.id} label="Link billing" /></details> : null}<h2 className="text-sm font-semibold">4. Reagents</h2>{reagentsFor(target)}</> : null}
    </>}
  </section>;
}

export function InstrumentEconomicsWorkspace({ embedded = false, onOpenItemAreas }: { embedded?: boolean; onOpenItemAreas?: (search: string) => void } = {}) {
  const [data, setData] = useState<EconomicsWorkspaceData | null>(null); const [error, setError] = useState(''); const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('Instruments'); const [accountsOpen, setAccountsOpen] = useState(false); const [queue, setQueue] = useState<'all' | 'approval' | 'reagents'>('all'); const [expandedId, setExpandedId] = useState('');
  const [costReviewWanted, setCostReviewWanted] = useState(false);
  const costReview = useCostReview({ enabled: !!data && (costReviewWanted || accountsOpen), generation: data?.generation });
  const activateCostReview = useCallback(() => setCostReviewWanted(true), []);
  const [portfolioFilters, setPortfolioFilters] = useState<EconomicPortfolioFilters>({ query: '', health: 'all', kind: 'all' });
  const [savedEntity, setSavedEntity] = useState<SavedInstrumentEntity | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 5000); return () => window.clearTimeout(timer); }, [notice]);
  const retryKey = useRef<{ signature: string; key: string } | null>(null);
  const pendingCommand = useRef<{ action: EconomicAction; payload: Record<string, unknown>; key: string; form: HTMLFormElement | null } | null>(null);
  const [unresolved, setUnresolvedState] = useState(false); const [busy, setBusy] = useState(false); const busyRef = useRef(false);
  const unresolvedRef = useRef(false);
  const setUnresolved = useCallback((value: boolean) => {
    unresolvedRef.current = value;
    setUnresolvedState(value);
  }, []);
  const [savedCommandActor, setSavedCommandActor] = useState<string | null>(null);
  const recoveryReference = useRef<EconomicRecoveryReference | null>(null);
  const [hasSavedPayload, setHasSavedPayload] = useState(false);
  const measurementElement = useRef<HTMLElement>(null);
  const dirtyForms = useRef(new Set<HTMLElement>());
  const [coverageVersion, setCoverageVersion] = useState(0);
  const [figuresUpdating, setFiguresUpdating] = useState(false);
  const [figuresUpdated, setFiguresUpdated] = useState(false);
  const wasPending = useRef(false);
  const readView = useRef<Exclude<EconomicsReadView, 'full'>>('summary');
  const readSequence = useRef(0);
  const lastSummary = useRef<EconomicsWorkspaceData | null>(null);
  const inFlightRead = useRef<{ view: EconomicsReadView; promise: Promise<boolean>; signal?: AbortSignal } | null>(null);
  const backgroundReadStarted = useRef(false);
  const loadRef = useRef<(signal?: AbortSignal, view?: Exclude<EconomicsReadView, 'full'>, quiet?: boolean) => Promise<boolean>>(async () => false);
  const loadMeasurement = useRef<{ data: EconomicsWorkspaceData; startedAt: number; parsedAt: number; signal?: AbortSignal; details: { serverTiming: string | null; responseBytes: number | null; targetCount: number; sourceLineCount: number | null } } | null>(null);
  const load = useCallback((signal?: AbortSignal, view: Exclude<EconomicsReadView, 'full'> = 'summary', quiet = false) => {
    const pending = inFlightRead.current;
    if (pending && !pending.signal?.aborted && viewRank[pending.view] >= viewRank[view]) return pending.promise;
    let reloadSummaryAfter: number | null = null;
    const promise = (async () => {
      const sequence = ++readSequence.current;
      let accessRevoked = false;
      if (!quiet) {
        setLoading(true);
        loadMeasurement.current = null;
        try { measurementElement.current?.removeAttribute('data-load-sample'); } catch { /* optional */ }
      }
      const startedAt = quiet ? null : startLoadMeasurement();
      try {
        const response = await fetch('/api/instrument-economics', { cache: 'no-store', signal, headers: { 'x-stockflow-economics-view': view === 'detail' ? 'detail_slim' : view } });
        if (signal?.aborted || sequence !== readSequence.current) return false;
        if (response.status === 401 || response.status === 403) {
          accessRevoked = true;
          lastSummary.current = null;
          setData(null); setExpandedId(''); setNotice('');
          const body = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(body.error || 'Financial access is no longer available. Sign in and refresh.');
        }
        let body = await readJsonBody<EconomicsWorkspaceData & { error?: string }>(response);
        if (signal?.aborted || sequence !== readSequence.current) return false;
        if (!response.ok) throw new Error(body.error || 'Unable to load instrument economics.');
        if (view === 'detail') {
          const merged = lastSummary.current && mergeDetail(lastSummary.current, body);
          if (!merged) {
            backgroundReadStarted.current = false;
            // Return false so an awaiting form cannot proceed with summary-only data.
            reloadSummaryAfter = sequence;
            return false;
          }
          body = merged;
        } else if (body.readView === 'summary') {
          lastSummary.current = body;
          backgroundReadStarted.current = false;
        }
        readView.current = body.readView === 'summary' ? 'summary' : 'detail';
        if (startedAt !== null && !signal?.aborted) {
          try {
            const bytes = response.headers.get('x-stockflow-response-bytes');
            loadMeasurement.current = { data: body, startedAt, parsedAt: performance.now(), signal, details: {
              serverTiming: response.headers.get('server-timing')?.slice(0, 1024) ?? null,
              responseBytes: bytes && /^\d+$/.test(bytes) && Number.isSafeInteger(Number(bytes)) ? Number(bytes) : null,
              targetCount: body.targets.length, sourceLineCount: body.sourceLineCount ?? null,
            } };
          } catch { /* optional */ }
        }
        setData(body);
        try { recoveryReference.current = readEconomicRecoveryReference(window.sessionStorage); } catch (cause) { setUnresolved(true); throw cause; }
        if (recoveryReference.current) { setUnresolved(true); setSavedCommandActor(recoveryReference.current.actorEmail); }
        const savedActor = pendingCommand.current?.payload.expectedActorEmail ?? recoveryReference.current?.actorEmail;
        setError(savedActor && savedActor !== body.actorEmail ? 'A saved command belongs to another account. Sign in with the original account and refresh before retrying.' : '');
        if (body.readView !== 'summary' && view === 'summary' && body.targets.length === 1) setExpandedId(body.targets[0].id);
        if (!quiet && body.readView === 'summary' && !backgroundReadStarted.current && !recoveryReference.current) {
          backgroundReadStarted.current = true;
          const scheduledAfter = readSequence.current;
          window.setTimeout(() => {
            if (readSequence.current !== scheduledAfter || viewRank[readView.current] >= viewRank.detail) return;
            void loadRef.current(undefined, 'detail', true);
          }, 0);
        }
        return true;
      }
      catch (cause) {
        if (signal?.aborted || sequence !== readSequence.current) return false;
        if (quiet && !accessRevoked) return false;
        setError(cause instanceof Error ? cause.message : 'Unable to load instrument economics.'); return false;
      }
      finally { if (!quiet && !signal?.aborted && sequence === readSequence.current) setLoading(false); }
    })();
    const flight = { view, promise, signal };
    inFlightRead.current = flight;
    void promise.finally(() => { if (inFlightRead.current === flight) inFlightRead.current = null; });
    // Retry only after this flight's cleanup, retaining abort and newer-read protections.
    void promise.then(() => {
      if (reloadSummaryAfter !== null && !signal?.aborted && reloadSummaryAfter === readSequence.current) void loadRef.current(signal, 'summary', false);
    });
    return promise;
  }, [setUnresolved]);
  useEffect(() => { loadRef.current = load; }, [load]);
  const onCoveragePending = useCallback((pending: boolean, hasPendingSince: boolean) => {
    setFiguresUpdating(pending);
    const cleared = wasPending.current && !hasPendingSince;
    wasPending.current = hasPendingSince;
    if (pending) setFiguresUpdated(false);
    if (!cleared) return;
    const dirty = [...dirtyForms.current].some(form => form.isConnected && form.getClientRects().length > 0);
    if (busyRef.current || unresolvedRef.current || pendingCommand.current || recoveryReference.current || dirty) setFiguresUpdated(true);
    else { setFiguresUpdated(false); void loadRef.current(); }
  }, []);
  useEffect(() => {
    const root = measurementElement.current;
    const changed = (event: Event) => {
      const target = event.target as HTMLElement;
      const form = target.closest('form') ?? (target.matches('input[type="checkbox"]') ? target.closest('section') : null);
      if (form) dirtyForms.current.add(form);
    };
    root?.addEventListener('input', changed);
    root?.addEventListener('change', changed);
    return () => { root?.removeEventListener('input', changed); root?.removeEventListener('change', changed); };
  }, []);
  useEffect(() => { const controller = new AbortController(); const timer = window.setTimeout(() => void load(controller.signal), 0); return () => { window.clearTimeout(timer); controller.abort(); }; }, [load]);
  useEffect(() => {
    const sample = loadMeasurement.current;
    if (!sample || sample.data !== data) return;
    const frame = requestAnimationFrame(() => {
      if (loadMeasurement.current !== sample || sample.signal?.aborted) return;
      loadMeasurement.current = null;
      try {
        const renderedAt = performance.now();
        performance.mark('sf-economics-fetch-start', { startTime: sample.startedAt });
        performance.mark('sf-economics-parsed', { startTime: sample.parsedAt });
        performance.mark('sf-economics-rendered', { startTime: renderedAt });
        performance.measure('sf-economics-load', 'sf-economics-fetch-start', 'sf-economics-rendered');
        measurementElement.current?.setAttribute('data-load-sample', JSON.stringify({ ...sample.details,
          durationMs: renderedAt - sample.startedAt, fetchParseMs: sample.parsedAt - sample.startedAt,
          renderAfterParseMs: renderedAt - sample.parsedAt,
        }));
      } catch { /* optional */ }
    });
    return () => cancelAnimationFrame(frame);
  }, [data]);
  const visibleTargets = useMemo(() => filterEconomicTargets(data?.targets ?? [], portfolioFilters).filter(target => queue === 'approval' ? target.approval === 'proposed' : queue === 'reagents' ? !hasReagents(target, data!) : true).sort((a, b) => Number(b.approval === 'proposed') - Number(a.approval === 'proposed') || (BigInt(a.outstandingPaise) > BigInt(b.outstandingPaise) ? -1 : BigInt(a.outstandingPaise) < BigInt(b.outstandingPaise) ? 1 : 0)), [data, portfolioFilters, queue]);
  const labs = useMemo(() => data?.businessDate ? labTotals(visibleTargets, data.businessDate) : [], [data, visibleTargets]);
  const coveredLabs = useMemo(() => new Set((data?.businessDate ? labTotals(data.targets, data.businessDate) : []).filter(lab => lab.outstandingPaise === BigInt(0)).map(lab => lab.key)), [data]);
  /** Load detail only when the screen needs it. Source lines use paged reads. */
  async function ensureView(view: Exclude<EconomicsReadView, 'full'>) {
    if (viewRank[(data?.readView ?? 'full') as EconomicsReadView] >= viewRank[view]) return true;
    const pending = inFlightRead.current;
    const loaded = await (pending && !pending.signal?.aborted && viewRank[pending.view] >= viewRank[view] ? pending.promise : load(undefined, view));
    if (!loaded) setError(current => current || "Couldn't load the instrument details.");
    return loaded;
  }
  const switching = useRef(false);
  const [waitingTab, setWaitingTab] = useState<string | null>(null);
  async function switchTab(name: string, change: () => void, needsDetail = true) {
    if (switching.current) return;
    switching.current = true;
    setWaitingTab(name);
    try {
      if (needsDetail && !await ensureView('detail')) return;
      change();
    } finally { switching.current = false; setWaitingTab(null); }
  }
  async function openTab(name: Tab) {
    await switchTab(name, () => setTab(name), name !== 'Instruments');
  }
  async function openAccounts() {
    await switchTab('Accounts review', () => { setAccountsOpen(value => !value); setCostReviewWanted(true); });
  }
  async function toggleTarget(targetId: string) {
    if (expandedId === targetId) { setExpandedId(''); return true; }
    if (!await ensureView('detail')) return false;
    setExpandedId(targetId);
    return true;
  }
  async function sendCommand(commandToSend: { action: EconomicAction; payload: Record<string, unknown>; key: string; form: HTMLFormElement | null }, refresh = true) {
    if (busyRef.current) return; busyRef.current = true; setBusy(true); setHasSavedPayload(true); setNotice(''); setError('');
    try {
      const reference = { action: commandToSend.action, key: commandToSend.key, actorEmail: String(commandToSend.payload.expectedActorEmail) };
      writeEconomicRecoveryReference(window.sessionStorage, reference);
      recoveryReference.current = reference;
      const response = await fetch('/api/instrument-economics', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: commandToSend.action, payload: { ...commandToSend.payload, idempotencyKey: commandToSend.key } }) });
      if (response.status === 401 || response.status === 403) {
        setData(null); setExpandedId(''); setNotice('');
        pendingCommand.current = commandToSend; setUnresolved(true);
        const body = await response.json().catch(() => ({})) as { error?: string };
        setError(body.error || 'Financial access is no longer available. Sign in with the original account and refresh.');
        return;
      }
      let body: { entityId?: string; error?: string; autoApproved?: { paybackMonths?: number | string; attractiveMonths?: number } };
      try { body = await response.json() as typeof body; }
      catch { pendingCommand.current = commandToSend; setUnresolved(true); setError('The server response could not be read, so the result is unknown. Retry the saved command with the same request key.'); return; }
      if (!response.ok) {
        const transient = response.status === 429 || response.status >= 500;
        if (transient && /duplicate key value/.test(body.error ?? '')) { clearEconomicRecoveryReference(window.sessionStorage); recoveryReference.current = null; pendingCommand.current = null; setHasSavedPayload(false); retryKey.current = null; setSavedCommandActor(null); setUnresolved(false); setError(friendlyEconomicError(body.error) ?? ''); }
        else if (transient) { pendingCommand.current = commandToSend; setUnresolved(true); setError(body.error || `The result for ${commandToSend.action} is unknown. Retry the saved command with the same request key.`); }
        else { clearEconomicRecoveryReference(window.sessionStorage); recoveryReference.current = null; pendingCommand.current = null; setHasSavedPayload(false); retryKey.current = null; setSavedCommandActor(null); setUnresolved(false); setError(friendlyEconomicError(body.error) || `Unable to complete ${commandToSend.action}.`); }
        return;
      }
      clearEconomicRecoveryReference(window.sessionStorage); recoveryReference.current = null;
      pendingCommand.current = null; setHasSavedPayload(false); retryKey.current = null; setSavedCommandActor(null); setUnresolved(false); setNotice(economicCommandNotice(body)); if (commandToSend.form?.isConnected) { commandToSend.form.reset(); dirtyForms.current.delete(commandToSend.form); } setCoverageVersion(value => value + 1); if (refresh) await load();
      if (body.entityId && (commandToSend.action === 'register_historical_instrument' || commandToSend.action === 'create_target')) setSavedEntity({ action: commandToSend.action, id: body.entityId, key: commandToSend.key });
      return body;
    } catch (cause) {
      pendingCommand.current = commandToSend; setUnresolved(true); setError(`${cause instanceof Error ? cause.message : 'Network error'} The result is unknown. Retry the saved command with the same request key.`);
    } finally { busyRef.current = false; setBusy(false); }
  }
  const runInstrumentCommand: InstrumentAddCommand = async (action, payload, key, refresh = true) => {
    if (!data?.actorEmail || busyRef.current || (recoveryReference.current && recoveryReference.current.key !== key)) return null;
    const next = pendingCommand.current?.key === key ? pendingCommand.current : { action, payload: { ...payload, expectedActorEmail: data.actorEmail }, key, form: null };
    if (next.payload.expectedActorEmail !== data.actorEmail) return null;
    pendingCommand.current = next; setSavedCommandActor(data.actorEmail);
    return await sendCommand(next, refresh) ?? null;
  };
  async function recoverCommand(closeUnresolved: boolean) {
    const reference = recoveryReference.current;
    if (!reference || busyRef.current || reference.actorEmail !== data?.actorEmail) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api/instrument-economics', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'recover_economic_command', payload: { commandAction: reference.action, commandKey: reference.key, expectedActorEmail: reference.actorEmail, closeUnresolved } }) });
      if (response.status === 401 || response.status === 403) { setData(null); setExpandedId(''); setNotice(''); }
      const body = await readJsonBody<{ status?: string; error?: string }>(response);
      if (!response.ok) throw new Error(body.error || 'Unable to check the saved command.');
      if (body.status !== 'accepted' && body.status !== 'not_saved') { setError('The result is still unknown. Check again, or close the unresolved request to block any late save before entering another command.'); return; }
      clearEconomicRecoveryReference(window.sessionStorage); recoveryReference.current = null; pendingCommand.current = null; setHasSavedPayload(false); retryKey.current = null;
      setSavedCommandActor(null); setUnresolved(false); setNotice(body.status === 'accepted' ? 'The original command was saved. Workspace refreshed.' : 'The request was closed before saving. Late delivery is blocked; you can enter a new command.'); if (body.status === 'accepted') setCoverageVersion(value => value + 1); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to check the saved command.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function submit(event: SubmitEvent<HTMLFormElement>, action: EconomicAction, targetCase?: LeakageCase, opportunity?: EconomicsWorkspaceData['leakage'][number]) {
    event.preventDefault(); if (!data || busyRef.current || (unresolved && !pendingCommand.current)) return; const form = event.currentTarget; const raw: Record<string, unknown> = {};
    for (const [key, value] of new FormData(form).entries()) raw[key] = value;
    const payload: Record<string, unknown> = { ...raw, expectedActorEmail: data.actorEmail };
    try {
      if (!data.actorEmail) throw new Error('Refresh instrument economics before saving.');
      if (action === 'set_item_group_mapping') {
        const target = data.targets.find(row => row.id === raw.targetId && row.kind === 'placement');
        const catalog = target ? (data.itemGroupCatalogs ?? []).find(row => row.id === raw.expectedCatalogId && row.current && row.companyId === target.companyId) : undefined;
        if (!target || !catalog || typeof raw.groupId !== 'string' || !catalog.groups.some(group => group.id === raw.groupId)) throw new Error('Select an instrument and a group from its current Tally item catalog. Sync Tally and refresh if no current catalog is available.');
      }
      if (action === 'create_case' || action === 'update_case') Object.assign(payload, buildLeakageClassification(new FormData(form)));
      if (action === 'review_acquisition' && !(data.acquisitionReviewItems ?? []).some(item => item.targetId === payload.targetId && item.changed && item.proposedAmountPaise != null)) throw new Error('The acquisition source is missing or incompatible. Investigate its Tally evidence before reviewing capital.');
      for (const key of ['capitalPaise', 'monthlyRevenuePaise', 'monthlyGpPaise', 'amountPaise', 'expectedUnitPricePaise', 'expectedUnitCostPaise']) if (typeof payload[key] === 'string' && payload[key] !== '') payload[key] = rupeesToPaise(String(payload[key]));
      if (action === 'set_expectation') {
        const items: Record<string, string>[] = [];
        const itemValue = (key: string) => typeof raw[key] === 'string' ? raw[key] as string : '';
        for (let index = 0; index < 5; index++) {
          const productId = itemValue(`itemProductId${index}`).trim(); const units = itemValue(`itemUnits${index}`).trim();
          const baseUnit = itemValue(`itemBaseUnit${index}`).trim(); const price = itemValue(`itemPrice${index}`).trim(); const cost = itemValue(`itemCost${index}`).trim();
          if (![productId, units, baseUnit, price, cost].some(Boolean)) continue;
          if (!productId || !units || !baseUnit || !price || !cost) throw new Error(`Complete every field in product row ${index + 1}, or leave the row empty.`);
          items.push({ productId, baseUnit, expectedMonthlyUnits: units, expectedUnitPricePaise: rupeesToPaise(price), expectedUnitCostPaise: rupeesToPaise(cost) });
        }
        if (new Set(items.map(item => item.productId)).size !== items.length) throw new Error('Each expectation row must use a different product.');
        if (items.length) payload.items = items;
        for (const key of Object.keys(payload)) if (/^item(?:ProductId|Units|BaseUnit|Price|Cost)\d+$/.test(key)) delete payload[key];
      }
      if (action === 'set_group_members') { payload.members = [{ placementId: payload.placementId, effectiveFrom: payload.effectiveFrom, effectiveTo: payload.effectiveTo || null }]; delete payload.placementId; }
      if (action === 'set_allocation') {
        payload.shares = buildAllocationShares(raw);
        for (const key of Object.keys(payload)) if (/^allocation(?:TargetId|Percent)\d+$/.test(key)) delete payload[key];
      }
      if (action === 'verify_cost') {
        if (!costReview.review || costReview.loading || costReview.error) throw new Error('Sales waiting for cost are still loading. Try again.');
        payload.purchaseAllocations = buildPurchaseAllocations(raw, costReview.lines);
        for (const key of Object.keys(payload)) if (/^purchase(?:LineId|Quantity)\d+$/.test(key)) delete payload[key];      }
      if (action === 'claim_recovery' && raw.shareBasisPoints && (!Number.isInteger(Number(raw.shareBasisPoints)) || Number(raw.shareBasisPoints) < 1 || Number(raw.shareBasisPoints) > 10000)) throw new Error('Recovery share must be a whole number from 1 to 10000 basis points.');
      if (action === 'record_observation') {
        const count = Number(raw.testCount); const perUnit = Number(raw.testsPerUnit);
        if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(perUnit) || perUnit <= 0) throw new Error('Enter a nonnegative whole test count and positive tests per unit.');
        const opening = raw.openingStock; const closing = raw.closingStock;
        if (Boolean(opening) !== Boolean(closing)) throw new Error('Enter both opening and closing stock, or leave both blank.');
        for (const key of ['qcUnits', 'openingStock', 'closingStock', 'externalSupply']) if (raw[key] !== undefined && (!Number.isFinite(Number(raw[key])) || Number(raw[key]) < 0)) throw new Error(`${key} must be a nonnegative number.`);
        if (raw.netTransfers !== undefined && !Number.isFinite(Number(raw.netTransfers))) throw new Error('Net transfers must be a signed number.');
      }
      if (action === 'create_target' && typeof payload.capitalPaise === 'string' && BigInt(payload.capitalPaise) > BigInt(0) && !(typeof raw.capitalEvidence === 'string' && raw.capitalEvidence.trim())) throw new Error('Add purchase or approval evidence for nonzero capital exposure.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the entered values.'); return; }
    if (payload.directorException === 'on') payload.directorException = true;
    if (payload.confirmCancellation === 'on') payload.confirmCancellation = true;
    if (targetCase) { payload.caseId = targetCase.id; payload.expectedVersion = targetCase.version; }
    if (opportunity) Object.assign(payload, { expectedGeneration: data.generation, targetId: opportunity.targetId, opportunityProductId: opportunity.productId, windowFrom: opportunity.windowFrom, windowTo: opportunity.windowTo });
    const signature = JSON.stringify({ action, payload });
    if (pendingCommand.current && pendingCommand.current.key && signature !== JSON.stringify({ action: pendingCommand.current.action, payload: pendingCommand.current.payload })) { setError('A previous command has an unknown result. Retry that saved command before starting or changing another command.'); return; }
    if (unresolved && pendingCommand.current) { await sendCommand(pendingCommand.current); return; }
    if (!retryKey.current || retryKey.current.signature !== signature) retryKey.current = { signature, key: crypto.randomUUID() };
    const next = { action, payload, key: retryKey.current.key, form }; pendingCommand.current = next; setSavedCommandActor(data.actorEmail); return await sendCommand(next);
  }
  const canRetrySavedCommand = !!data?.canManage && savedCommandActor === data.actorEmail && hasSavedPayload;
  const approvalCount = data?.targets.filter(row => row.approval === 'proposed').length ?? 0;
  const withoutReagents = data?.targets.filter(row => !hasReagents(row, data)).length ?? 0;
  const todoCount = typeof data?.todoCount === 'number' ? data.todoCount : 0;
  const portfolio = (data?.targets ?? []).filter(row => !row.pooledIn && row.approval !== 'proposed');
  const totals = economicsTotals(portfolio);
  return <OpenItemAreasContext.Provider value={onOpenItemAreas}><CostReviewContext.Provider value={{ ...costReview, activate: activateCostReview }}><main ref={measurementElement} data-economics-workspace="" className={`${embedded ? 'h-full min-h-0' : 'h-dvh'} overflow-y-auto overflow-x-hidden bg-sf-page text-[13px] text-sf-strong [&_h2]:text-sm [&_h3]:text-sm [&_.text-sm]:text-[13px] [&_strong]:font-semibold [&_.text-lg]:text-sm [&_.text-base]:text-sm [&_.text-xl]:text-sm [&_section_section]:rounded-none [&_section_section]:border-0 [&_section_section]:bg-transparent [&_section_section]:shadow-none [&_section_section]:p-2 [&_section_section]:mt-2 [&_.font-bold]:font-semibold [&_.font-extrabold]:font-semibold [&_.font-black]:font-semibold`}><div className="mx-auto max-w-7xl space-y-2 p-2 lg:p-3">
    <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-sf-line-soft">
      {embedded ? null : <Link href="/" aria-label="Back to workspace" className="inline-flex size-11 items-center justify-center text-sf-brand lg:size-8">←</Link>}<h1 className="text-sm font-semibold">Economics</h1>
      <nav aria-label="Economics sections" className="flex items-center gap-2">{(['Instruments', 'Add instrument'] as Tab[]).filter(name => name === 'Instruments' || data?.canManage).map(name => <button key={name} type="button" onClick={() => { setAccountsOpen(false); void openTab(name); }} disabled={loading || waitingTab !== null} aria-busy={waitingTab === name} aria-current={tab === name ? 'page' : undefined} style={{ textDecoration: 'none', borderBottomColor: tab === name ? undefined : 'transparent' }} className={`min-h-11 border-b-2 px-2 font-medium lg:min-h-8 ${tab === name ? 'border-sf-brand text-sf-brand' : 'border-transparent text-sf-muted no-underline'}`}>{name}{name === 'Instruments' ? ` ${data?.targets.length ?? 0}` : ''}</button>)}</nav>
      <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center justify-end gap-x-2 max-sm:justify-start lg:basis-0 lg:gap-x-3">
        {figuresUpdating ? <output className="text-xs text-sf-warning">Figures updating</output> : figuresUpdated ? <button type="button" disabled={busy || unresolved || loading} onClick={() => { setFiguresUpdated(false); void load(); }} className="min-h-11 text-xs text-sf-brand lg:min-h-8">Figures updated - Refresh</button> : null}
        {data ? <SalesCoverageCard key={data.actorEmail} compact roles={data.canAdministrator ? ['administrator'] : data.canManage ? ['management'] : ['accounts']} refreshVersion={coverageVersion} onPendingChange={onCoveragePending} extra={<CompanyEvidence data={data} />} onOpen={() => void ensureView('detail')} /> : null}
        <span title={economicTimestamp(data?.sourceImportedAt)} className="text-xs text-sf-muted">Tally {economicTimestamp(data?.sourceImportedAt)}</span>
        {data ? <button type="button" onClick={() => void openAccounts()} aria-expanded={accountsOpen} className="min-h-11 text-xs text-sf-brand rounded-lg border border-sf-line-strong bg-white px-2 lg:min-h-8">Accounts review ({todoCount})</button> : null}
        <button type="button" aria-label="Refresh" disabled={loading || busy || (unresolved && canRetrySavedCommand)} onClick={() => void load()} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-sf-line-strong disabled:opacity-50 lg:size-8"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" /></button>
      </div>
      {notice ? <output className="text-xs text-sf-success">{notice}</output> : null}
    </header>
    {error || unresolved ? <div role="alert" className="rounded-xl border border-sf-danger-line bg-sf-danger-soft p-4 text-sm text-sf-danger"><CircleAlert size={14} aria-hidden="true" className="shrink-0" />{error || 'A saved command is waiting for confirmation. Retry it with the original request key before making another change.'}{unresolved && canRetrySavedCommand ? <button type="button" disabled={busy} onClick={() => { const pending = pendingCommand.current; if (pending) void sendCommand(pending); }} className="ml-3 min-h-11 rounded-lg bg-sf-danger px-3 font-bold text-white disabled:opacity-50">{busy ? 'Retrying…' : 'Retry saved command'}</button> : null}{unresolved && savedCommandActor && savedCommandActor === data?.actorEmail ? <span className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void recoverCommand(false)} className="min-h-10 rounded-lg border border-sf-danger-line px-3 font-bold disabled:opacity-50">Check saved command</button>{data?.canManage ? <button type="button" disabled={busy} onClick={() => void recoverCommand(true)} className="min-h-10 rounded-lg bg-sf-danger px-3 font-bold text-white disabled:opacity-50">Close unresolved request</button> : null}<span className="basis-full text-xs">Closing checks the receipt first. A completed save is retained; otherwise any late delivery of this request is blocked.</span></span> : null}</div> : null}
    {loading ? <output className="block text-xs text-sf-muted">Loading economics {data ? 'details' : 'data'}…</output> : null}
    {data && accountsOpen ? <section aria-label="Accounts workspace"><button type="button" onClick={() => setAccountsOpen(false)} className="min-h-11 text-sf-brand">Back to instruments</button><AccountsDocumentReview data={data} /><TodoPanel data={data} />{data.canManage ? <CommandForm action="verify_cost" data={data} disabled={unresolved || busy} busy={busy} onSubmit={submit} /> : null}</section> : null}
    {data && !accountsOpen && tab === 'Instruments' ? <>
      <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto]">
        <InstrumentEconomicsPortfolioFilters filters={portfolioFilters} onChange={setPortfolioFilters} total={data.targets.length} matching={visibleTargets.length} />
        <div aria-label="Instrument queues" className="flex flex-wrap gap-1 max-sm:order-2 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:whitespace-nowrap max-sm:[&_button]:shrink-0">{([['all', 'All'], ['approval', `To approve ${approvalCount}`], ['reagents', `No reagents ${withoutReagents}`]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={queue === value} onClick={() => { setQueue(value); if (value === 'approval') { const first = data.targets.find(row => row.approval === 'proposed'); if (first && expandedId !== first.id) void toggleTarget(first.id); } }} className={`min-h-11 rounded-lg border px-2 text-xs lg:min-h-8 ${queue === value ? 'border-sf-brand text-sf-brand bg-sf-soft max-lg:font-semibold' : 'border-sf-line-strong text-sf-muted bg-white'}`}>{label}</button>)}</div>

      </div>
      {labs.length ? <details className="border-b border-sf-line-soft text-xs"><summary className="min-h-11 cursor-pointer py-3 text-sf-muted lg:min-h-8 lg:py-2">Lab totals · {labs.length} {labs.length === 1 ? 'lab' : 'labs'}</summary><div className="grid gap-2 lg:grid-cols-2">{labs.map(lab => <EconomicsLabTotal key={lab.key} lab={lab} forecastWindowMonths={data.policy.forecastWindowMonths} />)}</div></details> : null}
      <dl aria-label="Portfolio totals" className="grid grid-cols-2 gap-2 text-xs lg:grid-cols-4">{[
        ['Invested', totals.capitalPaise, 'bg-sf-soft text-sf-ink'],
        ['Recovered', totals.recoveryPaise, 'bg-sf-success-soft text-sf-success'],
        ['Still to recover', totals.outstandingPaise, 'bg-sf-warning-soft text-sf-warning'],
        ['Surplus', totals.surplusPaise, 'bg-sf-accent-soft text-sf-accent'],
      ].map(([label, value, tone]) => <div key={String(label)} className={`min-w-0 rounded-xl p-3 ${tone}`}><dt>{String(label)}</dt><dd className="mt-1 break-words font-semibold">{compactMoney(String(value))}{label === 'Surplus' ? totals.unconfirmedSurplus ? ' · to confirm*' : '' : totals.provisional ? '*' : ''}</dd></div>)}</dl>
      <section aria-label="Economic targets"><table className="block w-full border-collapse text-xs lg:table"><thead className="hidden text-left text-sf-muted lg:table-header-group"><tr className="border border-sf-line-strong bg-sf-soft"><th className="px-3 py-3 font-medium">Instrument</th><th className="px-3 py-3 font-medium">Recovered</th><th className="px-3 py-3 font-medium">To recover</th><th className="px-3 py-3 font-medium">6 months</th><th className="px-3 py-3 font-medium">Last month</th><th className="px-3 py-3 font-medium">Payback by</th></tr></thead><tbody className="block lg:table-row-group">{visibleTargets.map(target => <InstrumentRow key={`${queue}:${target.id}`} target={target} data={data} coveredByLabSurplus={target.approval === 'approved' && !target.pooledIn && BigInt(target.outstandingPaise) > BigInt(0) && coveredLabs.has(`${target.companyId}|${target.customerId}`)} expanded={expandedId === target.id} onToggle={() => toggleTarget(target.id)} disabled={unresolved || busy} busy={busy} figuresUpdating={figuresUpdating} onSubmit={submit} runCommand={runInstrumentCommand} />)}</tbody></table><p className="mt-2 text-xs text-sf-body">A lab&apos;s surplus counts against its own instruments only.</p>{!visibleTargets.length ? <Empty title={data.targets.length ? 'No matching instruments' : 'No instruments yet'} body={data.targets.length ? 'Change the search or filters to see more instruments.' : 'Use Add instrument to begin.'} /> : null}<p className="mt-2 text-xs text-sf-body">* Figures may still change while data or surplus is being confirmed. Bars: green profit, amber latest month fell, red loss; lighter means the month is incomplete.</p></section>
    </> : null}
    {data && !accountsOpen && tab === 'Add instrument' ? <AddInstrumentFlow savedEntity={savedEntity} data={data} disabled={unresolved || busy} busy={busy} onSubmit={submit} runCommand={runInstrumentCommand} onRefresh={load} onDone={async id => { if (await ensureView('detail')) { setQueue('all'); setPortfolioFilters({ query: '', health: 'all', kind: 'all' }); setExpandedId(id); setTab('Instruments'); requestAnimationFrame(() => document.getElementById('economics-instrument-' + id)?.scrollIntoView({ block: 'nearest' })); } }} /> : null}
  </div></main></CostReviewContext.Provider></OpenItemAreasContext.Provider>;
}

type PageResult<T> = { rows: T[]; total: number; limit: number; offset: number };
function useEconomicPage<T>(url: string, limit: number, normalize: (value: unknown) => PageResult<T>, enabled: boolean, generation?: string | null) {
  const [state, setState] = useState<{ rows: T[]; total: number | null; loading: boolean; error: boolean }>({ rows: [], total: null, loading: enabled, error: false });
  const offset = useRef(0);
  const pending = useRef(false);
  const lifecycle = useRef({ active: true });
  const load = useCallback(async (reset = false) => {
    if (pending.current) return;
    pending.current = true;
    const requestLifecycle = lifecycle.current;
    // Defer state changes so effect-triggered loads never update state synchronously.
    await Promise.resolve();
    if (!requestLifecycle.active) return;
    setState(previous => reset ? { rows: [], total: null, loading: true, error: false } : { ...previous, loading: true, error: false });
    try {
      const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}limit=${limit}&offset=${offset.current}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Page unavailable');
      const page = normalize(await response.json());
      if (!requestLifecycle.active) return;
      offset.current = page.offset + page.rows.length;
      setState(previous => ({ rows: [...previous.rows, ...page.rows], total: page.total, loading: false, error: false }));
    } catch {
      if (requestLifecycle.active) setState(previous => ({ ...previous, loading: false, error: true }));
    } finally {
      if (requestLifecycle.active) pending.current = false;
    }
  }, [url, limit, normalize]);
  useEffect(() => {
    const currentLifecycle = { active: true };
    lifecycle.current = currentLifecycle;
    pending.current = false;
    offset.current = 0;
    if (enabled) void load(true);
    else void Promise.resolve().then(() => {
      if (currentLifecycle.active) setState({ rows: [], total: null, loading: false, error: false });
    });
    return () => { currentLifecycle.active = false; };
  }, [enabled, generation, load]);
  return { ...state, more: () => void load() };
}
function PageStatus({ page }: { page: { loading: boolean; error: boolean; more: () => void } }) {
  return page.loading ? <output className="mt-3 block text-sm">Loading…</output> : page.error ? <div role="alert" className="mt-3 text-sm">Could not load records. <button type="button" onClick={page.more} className="min-h-11 rounded-lg border border-sf-line px-4 font-bold">Retry</button></div> : null;
}
function SourceLineEvidence() {
  const [opened, setOpened] = useState(false);
  const page = useEconomicPage('/api/instrument-economics/lines', 50, normalizeEconomicLinePage, opened);
  return <details onToggle={event => { if (event.currentTarget.open) setOpened(true); }} className="rounded-xl bg-sf-soft p-3">
    <summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Current source line evidence{typeof page.total === 'number' ? ` (${page.total})` : ''}</summary>
    <PageStatus page={page} />
    <ul className="mt-3 space-y-2 text-sm">{page.rows.map(row => <li key={row.id} className="border-t border-sf-line-soft pt-2"><strong>{row.kind}</strong> · {row.productName ? `${row.productName} (${row.productId})` : row.productId}<p className="text-xs text-sf-muted">{row.date} · {row.quantity} {row.unit} · {money(row.netSalesPaise)} · {row.voucherId} revision {row.revision}</p></li>)}{page.total === 0 ? <li>No source line details are available.</li> : null}</ul>
    {page.rows.length < (page.total ?? 0) ? <button type="button" disabled={page.loading} onClick={page.more} className="min-h-11 rounded-lg border border-sf-line px-4 text-sm font-bold">Show more</button> : null}
  </details>;
}

function recordText(record: Record<string, unknown>, ...keys: string[]) { for (const key of keys) { const value = record[key]; if (typeof value === 'string' || typeof value === 'number') return String(value); } return ''; }

export function CompanyEvidence({ data }: { data: EconomicsWorkspaceData }) {
  return <div className="space-y-2 text-xs"><section aria-label="Economics data coverage" className="grid grid-cols-2 gap-3"><Metric label="Tally lines imported" value={data ? String(data.sourceLineCount) : '—'} /><Metric label="Sales not linked to an instrument" value={data ? money(data.unattributedPaise) : '—'} /><Metric label="Last Tally import" value={economicTimestamp(data?.sourceImportedAt)} hint={data?.lastRebuiltAt ? `Figures recalculated ${economicTimestamp(data.lastRebuiltAt)}` : 'Figures not yet calculated'} /></section>{data ? <EconomicDocumentExclusions documents={data.sourceDocumentExclusions ?? []} total={data.sourceDocumentExclusionCount ?? 0} /> : null}{data?.reportingSummary ? <details className="rounded-xl border border-sf-line-soft bg-white p-4"><summary className="min-h-10 cursor-pointer py-2 text-sm font-bold">Monthly sales reconciliation<span className="ml-2 font-normal text-sf-muted">· Net {money(data.reportingSummary.netSalesPaise)}{Number(data.reportingSummary.missingCostLines ?? 0) > 0 ? ` · ${data.reportingSummary.missingCostLines} missing cost` : ''}</span></summary><dl className="mt-3 grid grid-cols-2 gap-2"><Metric label="Net Tally sales" value={money(data.reportingSummary.netSalesPaise)} /><Metric label="Attributed sales" value={money(data.reportingSummary.attributedSalesPaise)} /><Metric label="Unattributed sales" value={money(data.reportingSummary.unattributedSalesPaise)} /><Metric label="Excluded sales" value={money(data.reportingSummary.excludedSalesPaise)} /><Metric label="Instrument billing" value={money(data.reportingSummary.instrumentBillingSalesPaise ?? '0')} /><Metric label="Verified reagent cost" value={money(data.reportingSummary.verifiedCostPaise)} /><Metric label="Known reagent GP" value={money(data.reportingSummary.knownGpPaise)} hint="Verified-cost lines only; may be partial" /><Metric label="Lines missing cost" value={data.reportingSummary.missingCostLines == null ? 'Unavailable' : String(data.reportingSummary.missingCostLines)} /></dl><p className="mt-3 text-xs text-sf-muted">Reagent-attributed, unattributed, excluded and instrument billing sales reconcile to net Tally sales. Instrument billing reduces placement investment and is excluded from reagent GP. {money(data.reportingSummary.missingCostSalesPaise)} of attributed sales still needs verified purchase costs. Zero-revenue FOC lines can also lack cost; use the missing-line count, not the sales amount, to assess completeness.</p></details> : null}<SourceLineEvidence key={data.generation} /></div>;
}

export function EvidenceHistory({ data }: { data: EconomicsWorkspaceData }) {
  const [showAll, setShowAll] = useState(false);
  const instrumentBillings = data.instrumentBillings ?? []; const acquisitionReviews = data.acquisitionReviews ?? []; const memberships = data.groupMemberships ?? []; const ledger = data.ledger ?? []; const expectations = data.expectationHistory ?? []; const observations = data.observations ?? [];
  const showRows = <T,>(rows: T[]) => showAll ? rows : rows.slice(0, 10);
  const hasLongHistory = [memberships, instrumentBillings, acquisitionReviews, ledger, expectations, observations].some(rows => rows.length > 10);
  if (![instrumentBillings, acquisitionReviews, memberships, ledger, expectations, observations].some(rows => rows.length)) return null;
  return <details className="rounded-lg border border-sf-line-strong px-2 text-xs"><summary className="min-h-11 cursor-pointer py-3 lg:min-h-8 lg:py-2">History</summary><section className="text-xs [&_.text-sm]:text-xs">{hasLongHistory ? <button type="button" onClick={() => setShowAll(value => !value)} className="min-h-10 rounded-lg border border-sf-line px-3 text-sm font-bold text-sf-brand">{showAll ? 'Show first 10 records' : 'Show all evidence records'}</button> : null}{hasLongHistory && !showAll ? <p className="mt-2 text-xs text-sf-muted">Showing the first 10 records in longer lists.</p> : null}<div className="mt-4 grid gap-3 lg:grid-cols-2">
    {memberships.length ? <details className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Group memberships ({memberships.length})</summary><ul className="mt-3 space-y-2 text-sm">{memberships.length ? showRows(memberships).map(row => <li key={row.id} className="border-t border-sf-line-soft pt-2"><strong>{data.targets.find(target => target.id === row.groupId)?.name ?? row.groupId}</strong> includes {data.targets.find(target => target.id === row.placementId)?.name ?? row.placementId}<p className="text-xs text-sf-muted">{row.effectiveFrom}{row.effectiveTo ? ` through ${row.effectiveTo}` : ' · active'}</p></li>) : <li>No group memberships are recorded.</li>}</ul></details> : null}
    {ledger.length ? <details className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Money history ({ledger.length})</summary><ul className="mt-3 space-y-2 text-sm">{ledger.length ? showRows(ledger).map((row, index) => <li key={recordText(row, 'id') || index} className="border-t border-sf-line-soft pt-2"><strong>{recordText(row, 'kind').replaceAll('_', ' ')}</strong> · {money(recordText(row, 'amount_paise', 'amountPaise'))}<p className="text-xs text-sf-muted">{recordText(row, 'effective_date', 'effectiveDate')} · {recordText(row, 'reason')}</p></li>) : <li>No posted events are recorded.</li>}</ul></details> : null}
    {expectations.length ? <details className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Expectation history ({expectations.length})</summary><ul className="mt-3 space-y-2 text-sm">{expectations.length ? showRows(expectations).map((row, index) => { const items = Array.isArray(row.items) ? row.items.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item)) : []; return <li key={recordText(row, 'id') || index} className="border-t border-sf-line-soft pt-2"><strong>{data.targets.find(target => target.id === recordText(row, 'targetId', 'target_id'))?.name ?? 'Economic target'}</strong> · from {recordText(row, 'effectiveFrom', 'effective_from')}<p className="text-xs text-sf-muted">Monthly revenue {money(recordText(row, 'monthlyRevenuePaise', 'monthly_revenue_paise'))} · monthly GP {money(recordText(row, 'monthlyGpPaise', 'monthly_gp_paise'))} · {recordText(row, 'reason')}</p>{items.length ? <p className="mt-1 text-xs text-sf-muted">{items.map(item => `${recordText(item, 'productName', 'product_name', 'productId', 'product_id')} · ${recordText(item, 'expectedMonthlyUnits', 'expected_monthly_units')} ${recordText(item, 'baseUnit', 'base_unit')}`).join(' ; ')}</p> : null}</li>; }) : <li>No expectation revisions are recorded.</li>}</ul></details> : null}
    {observations.length ? <details className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Usage observations ({observations.length})</summary><ul className="mt-3 space-y-2 text-sm">{observations.length ? showRows(observations).map((row, index) => <li key={recordText(row, 'id') || index} className="border-t border-sf-line-soft pt-2"><strong>{recordText(row, 'product_id', 'productId')}</strong> · {recordText(row, 'base_unit', 'baseUnit')}<p className="text-xs text-sf-muted">{recordText(row, 'window_from', 'windowFrom')} to {recordText(row, 'window_to', 'windowTo')} · {recordText(row, 'test_count', 'testCount')} tests / {recordText(row, 'tests_per_unit', 'testsPerUnit')} tests per unit · QC {recordText(row, 'qc_units', 'qcUnits') || '0'}</p><p className="text-xs text-sf-muted">{recordText(row, 'evidence_reference', 'evidenceReference')} · stock {recordText(row, 'opening_stock', 'openingStock') || 'not supplied'} to {recordText(row, 'closing_stock', 'closingStock') || 'not supplied'} · transfers {recordText(row, 'net_transfers', 'netTransfers') || '0'} · external supply {recordText(row, 'external_supply', 'externalSupply') || '0'}</p></li>) : <li>No usage observations are recorded.</li>}</ul></details> : null}
    {instrumentBillings.length ? <details className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Instrument selling invoices ({instrumentBillings.length})</summary><ul className="mt-3 space-y-2 text-sm">{instrumentBillings.length ? showRows(instrumentBillings).map(row => <li key={row.target_id} className="border-t border-sf-line-soft pt-2"><strong>{data.targets.find(target => target.id === row.target_id)?.name ?? row.target_id}</strong><p>{row.source_id} / line {row.line_key}</p><p className="text-xs text-sf-muted">{row.actor} · {row.reason}{!row.current ? ' · Source evidence needs review' : ''}</p></li>) : <li>No instrument selling invoices linked.</li>}</ul></details> : null}
    {acquisitionReviews.length ? <details className="rounded-xl bg-sf-soft p-3"><summary className="-m-3 list-item cursor-pointer p-3 text-sm font-bold">Acquisition reviews ({acquisitionReviews.length})</summary><ul className="mt-3 space-y-2 text-sm">{acquisitionReviews.length ? showRows(acquisitionReviews).map(row => <li key={recordText(row, 'id')} className="border-t border-sf-line-soft pt-2"><strong>{data.targets.find(target => target.id === recordText(row, 'target_id'))?.name ?? recordText(row, 'target_id')}</strong> · review {recordText(row, 'revision')}<p>{money(recordText(row, 'previous_amount_paise'))} → {money(recordText(row, 'amount_paise'))}</p><p className="text-xs text-sf-muted">{recordText(row, 'actor')} · {recordText(row, 'recorded_at')} · {recordText(row, 'reason')}</p></li>) : <li>No acquisition reviews recorded.</li>}</ul></details> : null}
  </div></section></details>;
}
export function ItemGpBreakdown({ target, reportingFrom, reportingTo }: { target: EconomicTarget; reportingFrom: string; reportingTo: string }) {
  if (target.approval === 'proposed') return <section aria-label="Item sales and GP breakdown" className="rounded-2xl border border-sf-line bg-sf-info-soft p-4 text-sf-info sm:p-6"><h2 className="text-lg font-extrabold">Item sales and GP breakdown</h2><p className="mt-2 inline-flex items-center gap-1 text-sm"><Info size={14} aria-hidden="true" className="shrink-0" />Reagent sales and GP are pending approval. Imported invoices remain available in source evidence; pending totals do not mean no items were billed.</p></section>;
  const rows = target.itemBreakdown;
  const itemCount = new Set(rows?.map(row => row.productId)).size;
  const lineCount = rows?.reduce((total, row) => total + row.sourceLines, 0) ?? 0;
  const missing = rows?.reduce((total, row) => total + row.missingCostLines, 0) ?? 0;
  return <section aria-label="Item sales and GP breakdown" className="min-w-0 overflow-hidden rounded-2xl border border-sf-line-soft bg-white">
    <div className="p-4 sm:p-6">
      <h2 className="text-lg font-extrabold">Item sales and GP breakdown</h2>
      <p className="mt-1 text-sm text-sf-muted">{reportingPeriodLabel(reportingFrom, reportingTo)}. Only attributed reagent items; quantities and amounts include returns, credits and FOC.</p>
      {rows ? <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric label="Unique billed items" value={String(itemCount)} hint="Canonical Tally items counted once" />
        <Metric label="Invoice lines" value={String(lineCount)} />
        <Metric label="Net sales" value={reagentAmount(target, target.revenuePaise)} />
        <Metric label="Known GP" value={reagentAmount(target, target.knownGpPaise)} hint={missing ? `Partial · ${missing} ${missing === 1 ? 'line' : 'lines'} missing cost` : 'Verified purchase costs'} />
      </dl> : null}
      {missing > 0 ? <p className="mt-3 rounded-lg bg-sf-warning-soft p-3 text-sm text-sf-warning inline-flex items-center gap-1"><TriangleAlert size={14} aria-hidden="true" className="shrink-0" />Known cost and GP include verified lines only. Missing costs remain unavailable.</p> : null}
      {rows && rows.length > 0 ? <p className="mt-3 text-xs text-sf-muted sm:hidden">Swipe the item table to see purchase cost, GP and cost status.</p> : null}
    </div>
    {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to focus this horizontally scrollable table. */}
    {rows === undefined ? <p className="px-5 pb-5 text-sm text-sf-muted">Refresh to load the item breakdown.</p> : rows.length ? <section className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-sf-accent" tabIndex={0} aria-label="Scrollable item breakdown"><table aria-label="Monthly item sales and GP" className="w-full min-w-[720px] text-left text-sm">
      <thead className="bg-sf-soft text-xs text-sf-muted"><tr>{['Item', 'Net quantity', 'Net sales', 'Known purchase cost', 'Known GP', 'Cost status'].map(label => <th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={JSON.stringify([row.productId, row.unit])} className="border-t border-sf-soft">
        <th scope="row" className="max-w-64 break-words p-3 font-semibold">{row.productName || row.productId}<div className="mt-1 break-all text-xs font-normal text-sf-muted">{row.productId} · {row.sourceLines} invoice {row.sourceLines === 1 ? 'line' : 'lines'}</div></th>
        <td className="whitespace-nowrap p-3">{row.quantity.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')} {row.unit}</td>
        <td className="whitespace-nowrap p-3">{money(row.revenuePaise)}</td>
        <td className="whitespace-nowrap p-3">{money(row.knownCostPaise)}</td>
        <td className={`whitespace-nowrap p-3 font-bold ${row.knownGpPaise == null ? 'text-sf-muted' : row.knownGpPaise.startsWith('-') ? 'text-sf-danger' : 'text-sf-success'}`}>{money(row.knownGpPaise)}</td>
        <td className="p-3"><span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold ${row.missingCostLines ? 'bg-sf-warning-soft text-sf-warning' : 'bg-sf-success-soft text-sf-success'}`}>{row.missingCostLines ? <TriangleAlert size={12} aria-hidden="true" className="shrink-0" /> : <CircleCheck size={12} aria-hidden="true" className="shrink-0" />}{row.missingCostLines ? `${row.knownCostPaise == null ? 'Unavailable' : 'Partial'} · ${row.missingCostLines} ${row.missingCostLines === 1 ? 'line' : 'lines'} missing cost` : 'Verified'}</span></td>
      </tr>)}</tbody>
    </table></section> : <p className="px-5 pb-5 text-sm text-sf-muted">No attributed reagent items were billed in this reporting month.</p>}
  </section>;
}

function AttributionDrilldown({ targetId, lines }: { targetId: string; lines: NonNullable<EconomicsWorkspaceData['attributionLines']> }) {
  const rows = lines.filter(line => line.targetId === targetId);
  if (rows.length === 0) return null;
  return <section className="overflow-hidden rounded-2xl border border-sf-line-soft bg-white"><div className="p-4 sm:p-6"><h2 className="text-lg font-extrabold">Attributed source and GP evidence ({rows.length})</h2><p className="mt-1 text-sm text-sf-muted">Every current-generation line attributed to this target, including its cost evidence and exclusion reason when applicable.</p></div>{rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-sm"><thead className="bg-sf-soft text-xs text-sf-muted"><tr>{['Date / source revision', 'Product', 'Status / reason', 'Share', 'Quantity', 'Revenue', 'Cost', 'Known GP', 'Cost evidence'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id} className="border-t border-sf-soft"><td className="p-3">{row.date}<div className="text-xs text-sf-muted">{row.voucherId} · rev {row.revision}</div></td><td className="p-3">{row.productName || row.productId}<div className="text-xs text-sf-muted">{row.productId}</div></td><td className="p-3">{row.status}<div className="text-xs text-sf-muted">{row.reason}</div></td><td className="p-3">{row.shareBasisPoints} bps</td><td className="p-3">{row.quantity} {row.unit}</td><td className="p-3">{money(row.revenuePaise)}</td><td className="p-3">{money(row.costPaise)}</td><td className="p-3">{money(row.gpPaise)}</td><td className="p-3">{row.costEvidence || 'Unavailable'}</td></tr>)}</tbody></table></div> : <p className="px-5 pb-5 text-sm text-sf-muted">No attributed line-level evidence is available for this target.</p>}</section>;
}
function Empty({ title, body }: { title: string; body: string }) { return <div className="rounded-2xl border border-dashed border-sf-line bg-white p-8 text-center sm:col-span-2"><CircleDollarSign className="mx-auto text-sf-muted" aria-hidden="true" /><h2 className="mt-3 text-lg font-extrabold">{title}</h2><p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-sf-muted">{body}</p></div>; }
