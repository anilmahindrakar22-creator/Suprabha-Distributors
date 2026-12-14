import type { EconomicTarget, EconomicsWorkspaceData } from './instrument-economics-types';
import { recoverySurplusPaise } from './instrument-economics';

export function unconfirmedSurplus(target: EconomicTarget): boolean {
  return target.approval === 'approved' && !target.pooledIn && recoverySurplusPaise(target.capitalPaise, target.recoveryPaise) !== null
    && !(BigInt(target.outstandingPaise) === BigInt(0) && target.missingCostLines === 0 && target.health !== 'data_incomplete'
      && target.capitalEvidenceCurrent !== false && target.instrumentBillingCurrent !== false);
}

export type PaybackCell = { label: string; detail?: string; starred: boolean; tone: 'success' | 'ink' | 'warning' | 'danger' };
export function instrumentPayback(target: EconomicTarget, businessDate: string | undefined, policy: Pick<EconomicsWorkspaceData['policy'], 'attractiveMonths' | 'reviewMonths' | 'exceptionMonths'>): PaybackCell {
  const cell = (label: string, tone: PaybackCell['tone'] = 'ink', starred = false): PaybackCell => ({ label, tone, starred });
  if (target.approval === 'proposed') return cell('Awaiting approval');
  if (target.health === 'inactive' || (target.effectiveTo && businessDate && target.effectiveTo <= businessDate)) return cell('Ended');
  if (target.pooledIn) return cell('Pooled');
  const changing = target.health === 'data_incomplete' || unconfirmedSurplus(target);
  if (BigInt(target.outstandingPaise) === BigInt(0)) return cell('Paid back', 'success', changing);
  const months = target.forecastMonths ?? target.provisionalPaybackMonths;
  if (months != null && Number.isFinite(months) && months >= 0) {
    const tone = months <= policy.attractiveMonths ? 'success' : months <= policy.reviewMonths ? 'ink' : months <= policy.exceptionMonths ? 'warning' : 'danger';
    const starred = changing || target.forecastMonths == null;
    if (months > 120) return cell('Over 10 years', tone, starred);
    if (!businessDate || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) return cell('Waiting for data');
    const [year, month] = businessDate.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1 + Math.ceil(months), 1));
    return { label: new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date), detail: `${Math.ceil(months)} months`, tone, starred };
  }
  const latest = (target.monthlyGp ?? []).slice(-3);
  if (latest.length === 3 && latest.reduce((sum, row) => sum + BigInt(row.gpPaise), BigInt(0)) <= BigInt(0)) return cell('Not paying back', 'danger', changing);
  return cell(latest.length < 3 ? 'Too early' : 'Waiting for data', 'ink', changing);
}

/** Exact integer scaling keeps large paise values out of floating-point arithmetic. */
export function monthlyGpBars(months: NonNullable<EconomicTarget['monthlyGp']>) {
  const values = months.map(row => BigInt(row.gpPaise));
  const max = values.reduce((largest, value) => { const absolute = value < BigInt(0) ? -value : value; return absolute > largest ? absolute : largest; }, BigInt(1));
  return values.map((value, index) => ({
    height: Math.max(8, Number((value < BigInt(0) ? -value : value) * BigInt(100) / max)),
    tone: value < BigInt(0) ? 'loss' : index === values.length - 1 && index > 0 && value < values[index - 1] ? 'fell' : 'profit',
  }));
}
