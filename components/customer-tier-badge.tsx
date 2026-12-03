import { Award, Gem, Medal, type LucideIcon } from 'lucide-react';
import type { GrowthTier } from '@/lib/growth-tier-types';

const tierStyles: Record<GrowthTier, { label: string; Icon?: LucideIcon; iconClass?: string }> = {
  diamond: { label: 'Diamond', Icon: Gem, iconClass: 'text-cyan-600' },
  platinum: { label: 'Platinum', Icon: Award, iconClass: 'text-slate-600' },
  gold: { label: 'Gold', Icon: Medal, iconClass: 'text-yellow-600' },
  silver: { label: 'Silver', Icon: Medal, iconClass: 'text-zinc-400' },
  untiered: { label: 'Untiered' },
};

export function CustomerTierBadge({ tier }: { tier?: GrowthTier | null }) {
  if (!tier) return null;

  const { label, Icon, iconClass } = tierStyles[tier];
  const untiered = tier === 'untiered';
  return <span
    data-tier={tier}
    className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border ${tier === 'diamond' ? 'border-cyan-200 bg-cyan-50' : 'border-sf-line bg-white'} py-0.5 ${untiered ? 'px-1.5 text-sf-muted' : 'pl-1 pr-1.5 text-sf-ink'} text-[11px] font-semibold leading-none`}
    title={`${label} lab`}
  >
    {Icon && <Icon aria-hidden="true" className={`shrink-0 ${iconClass}`} size={12} strokeWidth={2.25} />}
    {label}
  </span>;
}
