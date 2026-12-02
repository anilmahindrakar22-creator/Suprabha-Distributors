import type { GrowthTier } from '@/lib/growth-tier-types';

const tierStyles: Record<GrowthTier, { label: string; color: string }> = {
  diamond: { label: 'Diamond', color: 'border-indigo-200 bg-indigo-50 text-indigo-900' },
  platinum: { label: 'Platinum', color: 'border-slate-300 bg-slate-200 text-slate-900' },
  gold: { label: 'Gold', color: 'border-amber-200 bg-amber-50 text-amber-900' },
  silver: { label: 'Silver', color: 'border-zinc-300 bg-white text-zinc-700' },
  untiered: { label: 'Untiered', color: 'border-sf-line bg-white text-sf-muted' },
};

export function CustomerTierBadge({ tier }: { tier?: GrowthTier | null }) {
  if (!tier) return null;

  const { label, color } = tierStyles[tier];
  return <span
    className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[11px] font-semibold leading-none ${color}`}
    title={`${label} lab`}
  >
    {label}
  </span>;
}
