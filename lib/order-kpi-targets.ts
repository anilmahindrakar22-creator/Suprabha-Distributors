// Owner decision, 15 Dec 2026: targets live in code; changing them needs a release.
export const orderKpiTargets = {
  orderFill: { percent: 95, direction: 'min' },
  sameDayDispatch: { percent: 70, direction: 'min' },
  corrections: { percent: 5, direction: 'max' },
  tallyVerified: { percent: 95, direction: 'min' },
} as const;
export const targetMinimumSample = 10;
export type TargetStatus = 'met' | 'missed' | 'too_early' | 'no_data';
type Target = { percent: number; direction: 'min' | 'max' };
export function targetStatus(rate: { numerator: number; denominator: number; percent: number | null }, target: Target): TargetStatus {
  if (rate.denominator === 0 || rate.percent === null) return 'no_data';
  if (rate.denominator < targetMinimumSample) return 'too_early';
  return (target.direction === 'min' ? rate.percent >= target.percent : rate.percent <= target.percent) ? 'met' : 'missed';
}
export function targetText(target: Target): string {
  return `Target ${target.percent}% or ${target.direction === 'min' ? 'more' : 'fewer'}`;
}
