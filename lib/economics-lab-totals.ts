import type { EconomicTarget } from '@/lib/instrument-economics-types';
import { unconfirmedSurplus } from './instrument-economics-payback';

export function instrumentRecovery(target: EconomicTarget) {
  const investment = BigInt(target.netInvestmentPaise ?? target.capitalPaise);
  const raw = BigInt(target.recoveryPaise) - BigInt(target.instrumentBillingPaise ?? '0');
  const recovered = raw < BigInt(0) ? BigInt(0) : raw > investment ? investment : raw;
  return { investment, recovered };
}

export function economicsTotals(targets: EconomicTarget[]) {
  const groups = new Map<string, EconomicTarget[]>();
  for (const target of targets) {
    const key = `${target.companyId}|${target.customerId}`;
    const members = groups.get(key) ?? [];
    members.push(target);
    groups.set(key, members);
  }
  const total = { capitalPaise: BigInt(0), recoveryPaise: BigInt(0), outstandingPaise: BigInt(0), surplusPaise: BigInt(0), unconfirmedSurplus: false, provisional: false };
  for (const members of groups.values()) {
    let investment = BigInt(0), recovery = BigInt(0), surplusBalance = BigInt(0);
    let unconfirmed = false;
    for (const target of members) {
      investment += BigInt(target.netInvestmentPaise ?? target.capitalPaise);
      recovery += BigInt(target.recoveryPaise) - BigInt(target.instrumentBillingPaise ?? '0');
      const memberUnconfirmed = target.health === 'data_incomplete' || target.missingCostLines > 0
        || target.capitalEvidenceCurrent === false || target.instrumentBillingCurrent === false || unconfirmedSurplus(target);
      unconfirmed ||= memberUnconfirmed;
      total.provisional ||= memberUnconfirmed;
      if (target.approval === 'approved' && !target.pooledIn) {
        surplusBalance += BigInt(target.recoveryPaise) - BigInt(target.capitalPaise);
      }
    }
    const recovered = recovery < BigInt(0) ? BigInt(0) : recovery > investment ? investment : recovery;
    const surplus = surplusBalance > BigInt(0) ? surplusBalance : BigInt(0);
    total.capitalPaise += investment;
    total.recoveryPaise += recovered;
    total.outstandingPaise += investment - recovered;
    total.surplusPaise += surplus;
    total.unconfirmedSurplus ||= surplus > BigInt(0) && unconfirmed;
  }
  return total;
}

export type LabMember = { id: string; name: string; capitalPaise: bigint; recoveryPaise: bigint; sharePercent: number; noReagentSales: boolean };
export type LabTotal = { key: string; customerName: string; members: LabMember[]; capitalPaise: bigint; recoveryPaise: bigint; outstandingPaise: bigint; surplusPaise: bigint; unconfirmedSurplus: boolean; provisional: boolean };

export function labTotals(targets: EconomicTarget[], businessDate: string): LabTotal[] {
  const groups = new Map<string, EconomicTarget[]>();
  for (const target of targets) {
    if (target.approval !== 'approved' || target.effectiveFrom > businessDate || (target.effectiveTo != null && target.effectiveTo <= businessDate) || (target.pooledIn != null && target.pooledIn !== '')) continue;
    const key = `${target.companyId}|${target.customerId}`;
    const members = groups.get(key) ?? [];
    members.push(target);
    groups.set(key, members);
  }

  const result: LabTotal[] = [];
  for (const [key, targetsInLab] of groups) {
    if (targetsInLab.length < 2 || targetsInLab.some(target => !/^-?\d+$/.test(target.capitalPaise) || !/^-?\d+$/.test(target.recoveryPaise))) continue;
    const totals = economicsTotals(targetsInLab);
    const memberRecovery = (target: EconomicTarget) => {
      const raw = BigInt(target.recoveryPaise) - BigInt(target.instrumentBillingPaise ?? '0');
      return raw > BigInt(0) ? raw : BigInt(0);
    };
    const recoveryPaise = targetsInLab.reduce((sum, target) => sum + memberRecovery(target), BigInt(0));
    const members = targetsInLab.map(target => ({
      id: target.id,
      name: target.name.endsWith(` · ${target.customerName}`) ? target.name.slice(0, -(` · ${target.customerName}`).length) : target.name,
      capitalPaise: instrumentRecovery(target).investment,
      recoveryPaise: memberRecovery(target),
      sharePercent: recoveryPaise <= BigInt(0) ? 0 : Number((memberRecovery(target) * BigInt(100) + recoveryPaise / BigInt(2)) / recoveryPaise),
      noReagentSales: target.reagentLifetime != null && target.reagentLifetime.lines === 0,
    })).sort((a, b) => a.recoveryPaise > b.recoveryPaise ? -1 : a.recoveryPaise < b.recoveryPaise ? 1 : 0);
    result.push({ key, customerName: targetsInLab[0].customerName, members, ...totals });
  }
  return result.sort((a, b) => a.outstandingPaise > b.outstandingPaise ? -1 : a.outstandingPaise < b.outstandingPaise ? 1 : a.customerName.localeCompare(b.customerName));
}
