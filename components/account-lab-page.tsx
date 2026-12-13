'use client';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

export type LabTabId = 'overview' | 'people' | 'instruments' | 'visits' | 'wallet';
export const labTabLabels: Record<LabTabId, string> = { overview: 'Overview', people: 'People', instruments: 'Instruments', visits: 'Visits', wallet: 'Wallet' };

/**
 * Shell for one lab: full screen below 1024 px, a sticky right-hand panel from 1024 px.
 * It only draws the chrome (Back, heading, tablist, panel). The caller owns the tab contents.
 */
export function AccountLabPage({ title, tabs, tab, onTab, onBack, focusMode = false, rootRef, children }: {
  title: string; tabs: LabTabId[]; tab: LabTabId; onTab: (tab: LabTabId) => void; onBack: () => void;
  /** Hides Back and the tabs while one contact is being rated, as the old card did. */
  focusMode?: boolean; rootRef?: { current: HTMLElement | null }; children: ReactNode;
}) {
  const prefix = useId();
  const root = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // A form that already took focus (Log visit from the list) keeps it.
    if (!root.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
  }, []);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, id: LabTabId) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.indexOf(id);
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    onTab(next);
    root.current?.querySelector<HTMLElement>(`[data-lab-tab="${next}"]`)?.focus();
  }
  return <section ref={node => { root.current = node; if (rootRef) rootRef.current = node; }} aria-label={`${title} lab page`}
    className="fixed inset-0 z-40 min-w-0 overflow-y-auto overscroll-contain bg-sf-page p-4 sm:p-6 lg:sticky lg:inset-auto lg:top-4 lg:z-auto lg:max-h-[calc(100dvh-2rem)] lg:rounded-xl lg:border lg:border-sf-line-soft lg:bg-sf-soft-0 lg:p-5">
    <div hidden={focusMode}><button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-sf-brand" onClick={onBack}><ArrowLeft aria-hidden="true" size={18} className="shrink-0" />Back to accounts</button></div>
    <h3 ref={heading} tabIndex={-1} aria-label={`${title} details`} className="mt-1 break-words text-lg font-bold text-sf-strong">{title}</h3>
    <div hidden={focusMode} role="tablist" aria-label="Lab sections" className="mt-3 flex gap-1 overflow-x-auto rounded-lg border border-sf-line p-1">
      {tabs.map(id => <button key={id} type="button" role="tab" id={`${prefix}-tab-${id}`} data-lab-tab={id} aria-selected={tab === id} aria-controls={`${prefix}-panel`} tabIndex={tab === id ? 0 : -1}
        className={`min-h-11 shrink-0 rounded-md px-3 text-sm ${tab === id ? 'bg-sf-accent-soft font-bold text-sf-brand' : 'text-sf-muted'}`} onClick={() => onTab(id)} onKeyDown={event => onKeyDown(event, id)}>{labTabLabels[id]}</button>)}
    </div>
    <div id={`${prefix}-panel`} role="tabpanel" aria-labelledby={`${prefix}-tab-${tab}`} className="mt-4 min-w-0 space-y-3">{children}</div>
  </section>;
}
