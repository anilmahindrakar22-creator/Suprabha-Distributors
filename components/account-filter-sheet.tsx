'use client';
import type { AccountTier } from '@/lib/account-types';
import { useEffect, useRef } from 'react';

const selectClass = 'min-h-11 w-full min-w-0 max-w-full rounded-xl border border-sf-line bg-sf-soft-0 px-3 text-sm text-sf-body outline-none focus:border-sf-mint';
const buttonClass = 'min-h-11 rounded-xl border border-sf-line px-3 text-sm font-bold text-sf-body disabled:opacity-50';

export type AccountFilterValues = { tier: AccountTier | ''; powerAlert: string; owner: string; territory: string; notBuying: boolean };
type Option = { value: string; label: string };

/**
 * Account filters in one place: a bottom sheet on phones, a popover from 640 px.
 * The parent owns the values and mounts this only while the sheet is open.
 */
export function AccountFilterSheet({ values, onChange, onClear, onClose, busy, idPrefix, powerOptions, owners, territories, showOwnerTerritory, showNotBuying, tierMonth }: {
  values: AccountFilterValues; onChange: (patch: Partial<AccountFilterValues>) => void; onClear: () => void; onClose: () => void; busy: boolean; idPrefix: string;
  /** Present only when the role may see the Power Map. */
  tierMonth?: string | null;
  powerOptions?: Option[]; owners: Option[]; territories: Option[]; showOwnerTerritory: boolean; showNotBuying: boolean;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { dialog.current?.querySelector<HTMLElement>('select, input, button')?.focus(); }, []);
  return <>
    <div aria-hidden="true" className="fixed inset-0 z-40 bg-black/30 sm:bg-transparent" onClick={onClose} />
    <div ref={dialog} role="dialog" aria-label="Refine accounts" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
      className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] space-y-3 overflow-y-auto rounded-t-2xl border border-sf-line-soft bg-sf-soft-0 p-4 shadow-lg sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 sm:rounded-xl">
      <div><label htmlFor={`${idPrefix}-tier`} className="text-xs text-sf-muted">Tier</label><select id={`${idPrefix}-tier`} disabled={busy} value={values.tier} onChange={event => onChange({ tier: event.target.value as AccountFilterValues['tier'] })} className={selectClass}><option value="">Any</option><option value="diamond">Diamond</option><option value="platinum">Platinum</option><option value="gold">Gold</option><option value="silver">Silver</option><option value="untiered">Untiered</option></select>{tierMonth ? <p className="mt-1 text-xs text-sf-muted">Tiers as of {new Date(`${tierMonth}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</p> : null}</div>
      {powerOptions ? <div><label htmlFor={`${idPrefix}-power`} className="text-xs text-sf-muted">Power Map</label><select id={`${idPrefix}-power`} disabled={busy} value={values.powerAlert} onChange={event => onChange({ powerAlert: event.target.value })} className={selectClass}><option value="">Any</option>{powerOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div> : null}
      {showOwnerTerritory ? <>
        <div><label htmlFor={`${idPrefix}-owner`} className="text-xs text-sf-muted">Owner</label><select id={`${idPrefix}-owner`} disabled={busy} value={values.owner} onChange={event => onChange({ owner: event.target.value })} className={selectClass}><option value="">Any</option>{owners.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
        <div><label htmlFor={`${idPrefix}-territory`} className="text-xs text-sf-muted">Territory</label><select id={`${idPrefix}-territory`} disabled={busy} value={values.territory} onChange={event => onChange({ territory: event.target.value })} className={selectClass}><option value="">Any</option><option value="none">No territory</option>{territories.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
      </> : null}
      {showNotBuying ? <label className="flex min-h-11 items-center gap-2 text-sm text-sf-body"><input type="checkbox" disabled={busy} checked={values.notBuying} onChange={event => onChange({ notBuying: event.target.checked })} className="size-5 shrink-0" />Not yet buying</label> : null}
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={onClear}>Clear all</button><button type="button" className={`${buttonClass} bg-sf-brand text-sf-soft-0`} onClick={onClose}>Done</button></div>
    </div>
  </>;
}
