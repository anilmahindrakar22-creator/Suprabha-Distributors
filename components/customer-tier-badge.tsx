import { Award, Gem, Medal, type LucideIcon } from 'lucide-react';
import type { GrowthTier } from '@/lib/growth-tier-types';

const tierStyles: Record<GrowthTier, { label: string; Icon?: LucideIcon; iconClass?: string; pill: string }> = {
  diamond: { label: 'Diamond', Icon: Gem, iconClass: 'text-cyan-600', pill: 'border-cyan-200 bg-cyan-50' },
  platinum: { label: 'Platinum', Icon: Award, iconClass: 'text-slate-800', pill: 'border-slate-400 bg-slate-200' },
  gold: { label: 'Gold', Icon: Medal, iconClass: 'text-yellow-700', pill: 'border-sf-line bg-white' },
  silver: { label: 'Silver', Icon: Medal, iconClass: 'text-zinc-400', pill: 'border-sf-line bg-white' },
  untiered: { label: 'Untiered', pill: 'border-sf-line bg-white' },
};

export function CustomerTierBadge({ tier }: { tier?: GrowthTier | null }) {
  if (!tier) return null;

  const { label, Icon, iconClass, pill } = tierStyles[tier];
  const untiered = tier === 'untiered';
  return <span
    data-tier={tier}
    className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border ${pill} py-0.5 ${untiered ? 'px-1.5 text-sf-muted' : 'pl-1 pr-1.5 text-sf-ink'} text-[11px] font-semibold leading-none`}
    title={`${label} lab`}
  >
    {Icon && <Icon aria-hidden="true" className={`shrink-0 ${iconClass}`} size={12} strokeWidth={2.25} />}
    {label}
  </span>;
}
