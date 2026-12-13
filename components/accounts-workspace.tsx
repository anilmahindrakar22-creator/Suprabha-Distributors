'use client';
import { useSearchUsage } from '@/lib/usage-client';

import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore, type ReactNode, type SubmitEvent } from 'react';
import { FlaskConical, List, ListFilter, X } from 'lucide-react';
import { AccountLabPage, type LabTabId } from '@/components/account-lab-page';
import { AccountFilterSheet, type AccountFilterValues } from '@/components/account-filter-sheet';
import { LabSizeEditor } from '@/components/lab-size-editor';
import { LabSizeCard } from '@/components/lab-size-card';
import { parseCustomerSheet, readCustomerMap, type CustomerSheetData } from '@/lib/customer-map';
import { NewVisitCustomer } from '@/components/new-visit-customer';
import { Briefcase, Calculator, Check, Coffee, Crown, FileSearch, Gavel, Handshake, Heart, Hourglass, ListChecks, Megaphone, MessageCircleQuestionMark, Snail, Timer, Users, Zap } from 'lucide-react';
import { ArrowLeft, Ban, CalendarCheck, CalendarClock, CalendarPlus, CalendarX, ChevronDown, CircleAlert, CircleCheck, CircleQuestionMark, ClipboardList, Ellipsis, FileClock, Info, Lightbulb, Mail, MapIcon, MapPin, MapPinOff, Network, Pencil, Phone, ShieldX, Signal, SkipForward, ThumbsUp, Trash2, TriangleAlert, User, UserCog, UserPlus, Wand } from 'lucide-react';
import { isInsideMarketArea, MARKET_AREA, parseLocationInput, powerAlerts, socialStyles, styleCues, withAccountContacts, type ContactStyle, type SocialStyle, type StyleCue, type AppContact, type ContactAssessment, type PowerAlert, type AccountRow, type AccountsResponse, type VisitOutcome } from '@/lib/account-types';
import { walletPowerAlertLabels, walletRoleLabels, walletCurrentRoleLabels, walletRoleMeanings, walletStanceLabels, walletStanceMeanings } from '@/lib/wallet-labels';
import { readJsonBody } from '@/lib/http-json';
import { reloadOnStaleChunk } from '../lib/stale-chunk-reload';
import { VisitReasonPicker, emptyVisitReason, visitReasonMissingSource, visitReasonPayload, type VisitReasonPickerValue } from '@/components/visit-reason-picker';

type Mode = 'mine' | 'all';
const CustomerLinks = lazy(() => import('./customer-links').then(module => ({ default: module.CustomerLinks })).catch(reloadOnStaleChunk));
const WalletWorkspace = lazy(() => import('./wallet-workspace').then(module => ({ default: module.WalletWorkspace })).catch(reloadOnStaleChunk));
const MyActions = lazy(() => import('./my-actions').then(module => ({ default: module.MyActions })).catch(reloadOnStaleChunk));
const CustomerMap = lazy(() => import('./customer-map').then(module => ({ default: module.CustomerMap })).catch(reloadOnStaleChunk));
const ProspectsView = lazy(() => import('./prospects-view').then(module => ({ default: module.ProspectsView })).catch(reloadOnStaleChunk));
const PowerMapInfluence = lazy(() => import('./power-map-influence').then(module => ({ default: module.PowerMapInfluence })).catch(reloadOnStaleChunk));
const ThisWeek = lazy(() => import('./this-week').then(module => ({ default: module.ThisWeek })).catch(reloadOnStaleChunk));
const InstrumentLab = lazy(() => import('./instrument-watch').then(module => ({ default: module.InstrumentLab })).catch(reloadOnStaleChunk));
const InstrumentSignalsList = lazy(() => import('./instrument-watch').then(module => ({ default: module.InstrumentSignalsList })).catch(reloadOnStaleChunk));
const AccountGrowth = lazy(() => import('./account-growth').then(module => ({ default: module.AccountGrowth })).catch(reloadOnStaleChunk));

type FormKind = 'visit' | 'location' | 'owner' | 'lab';
const inputClass = 'min-h-11 w-full min-w-0 max-w-full rounded-xl border border-sf-line bg-sf-soft-0 px-3 text-sm text-sf-body outline-none focus:border-sf-mint';
const buttonClass = 'min-h-11 rounded-xl border border-sf-line px-3 text-sm font-bold text-sf-body disabled:opacity-50';
const primaryClass = 'min-h-11 rounded-xl bg-sf-ink-hover px-4 text-sm font-bold text-sf-soft disabled:opacity-50';
const dangerClass = 'min-h-11 rounded-xl bg-sf-danger px-4 text-sm font-bold text-white disabled:opacity-50';
const actionClass = 'inline-flex items-center gap-2 min-h-11 rounded-xl border border-sf-line bg-white px-3 text-sm font-bold text-sf-brand disabled:opacity-50';
const chipClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-sf-line bg-white px-3 text-sm font-semibold text-sf-brand disabled:opacity-50';
const chipPrimaryClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg bg-sf-brand px-3 text-sm font-semibold text-white disabled:opacity-50';
const chipDangerClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-sf-danger-line bg-white px-3 text-sm font-semibold text-sf-danger disabled:opacity-50';
const contactActionClass = 'inline-flex min-h-11 items-center gap-2 px-1 text-xs text-sf-brand/80 disabled:opacity-50';
const outcomes: Record<VisitOutcome, string> = { met: 'Met', not_available: 'Not available', order_taken: 'Order taken', issue_raised: 'Issue raised', other: 'Other' };
const pinError = 'Paste a Google Maps link or two numbers like 18.52, 73.85';
const roleLabels = walletRoleLabels;
const stanceLabels = walletStanceLabels;
const isCurrentRole = (role: string): role is keyof typeof walletCurrentRoleLabels => role in walletCurrentRoleLabels;
const decidingRoles: string[] = ['final_approver', 'daily_orderer'];
const influenceLabels = { unknown: 'Unknown', high: 'High', medium: 'Medium', low: 'Low' };
const styleLabels: Record<SocialStyle, string> = { analytical: 'Analytical', driving: 'Driving', expressive: 'Expressive', amiable: 'Amiable' };
export function styleTip(styleKey: ContactStyle['state']) {
  if (styleKey === 'not_enough' || styleKey === 'not_clear') return null;
  return {
    analytical: "Bring the data: cost per test, validation papers, a written comparison. Don't rush.",
    driving: 'Lead with the result: savings, uptime, a clear recommendation. Keep it short.',
    expressive: 'Demo it, name reference labs, tell the bigger story.',
    amiable: 'Build trust: service plan, training, reliability. Reduce the risk of switching.',
  }[styleKey];
}
export function styleLine(style: ContactStyle) {
  if (style.override) return `${styleLabels[style.override.style]} (set by ${style.override.actor})`;
  if (style.state === 'not_enough') return `Style: not enough information (${style.distinctDates} of 3 meetings)`;
  if (style.state === 'not_clear') return 'Style: not clear yet. Keep rating after visits.';
  return `${styleLabels[style.state]} · ${style.confidence} confidence`;
}
const cueLabels: Record<StyleCue, string> = {
  cost_per_test: 'Cost per test or comparison', validation_data: 'Validation or QC papers', uptime_tat: 'Uptime or turnaround time',
  price_fast_decision: 'Price or a fast decision', new_tech_demo: 'New technology or demos', reference_labs: 'Reference labs',
  service_training: 'Service and training', stay_current_supplier: 'Staying with current supplier',
};
const behaviours = [
  { phrases: ['Speaks slowly and carefully', 'Speaks quickly and firmly'], icons: [Snail, Zap], question: (name: string) => `How did ${name} speak?` },
  { phrases: ['Asks questions, holds back opinions', 'States opinions'], icons: [MessageCircleQuestionMark, Megaphone], question: (name: string) => `Did ${name} ask or tell?` },
  { phrases: ['Follows our agenda', 'Takes control of the meeting'], icons: [ListChecks, Crown], question: () => 'Who led the meeting?' },
  { phrases: ['Wants time and consults others', 'Decides on the spot'], icons: [Hourglass, Gavel], question: (name: string) => `How did ${name} decide?` },
  { phrases: ['Talks tasks, facts, numbers', 'Talks people, stories'], icons: [Calculator, Users], question: (name: string) => `What did ${name} talk about?` },
  { phrases: ['Formal, reserved', 'Warm, animated'], icons: [Briefcase, Heart], question: (name: string) => `How did ${name} come across?` },
  { phrases: ['Strict on time, straight to business', 'Relaxed, enjoys small talk'], icons: [Timer, Coffee], question: (name: string) => `How did ${name} treat time?` },
  { phrases: ['Asks for proof and data', 'Goes by trust and peer labs'], icons: [FileSearch, Handshake], question: (name: string) => `What convinced ${name}?` },
] as const;

export function ratingChoice(step: number, value: number): { strength: 'Clearly' | 'Slightly'; phrase: string; side: 'left' | 'right'; iconCount: 1 | 2 } {
  const clearly = value === 1 || value === 4;
  const behaviour = behaviours[step].phrases[value <= 2 ? 0 : 1];
  return { strength: clearly ? 'Clearly' : 'Slightly', phrase: behaviour.charAt(0).toLowerCase() + behaviour.slice(1), side: value <= 2 ? 'left' : 'right', iconCount: clearly ? 2 : 1 };
}

function ContactSocial({ contact, canSeeStyle, visitId, attribution, renderActions, closeVersion, onOpen, prompt = false, autoOpen = false, sequence, onRatingOpenChange, onComplete, onCancel, busy = false, onBusy, onSaved }: {
  contact: AppContact; canSeeStyle?: boolean; visitId?: string; attribution?: ReactNode; prompt?: boolean;
  renderActions?: (rateButton: ReactNode, secondary: ReactNode) => ReactNode; closeVersion?: number; onOpen?: () => void;
  autoOpen?: boolean; sequence?: string; onRatingOpenChange?: (open: boolean) => void; onComplete?: () => void; onCancel?: () => void;
} & ContactCallbacks) {
  const prefix = useId();
  const [rating, setRating] = useState(autoOpen);
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const [ratings, setRatings] = useState<number[]>(Array(8).fill(0));
  const [cues, setCues] = useState<StyleCue[]>([]);
  const [history, setHistory] = useState(false);
  const [overriding, setOverriding] = useState(false);
  const [override, setOverride] = useState<SocialStyle | ''>(contact.style?.override?.style ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const origin = useRef<HTMLButtonElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const stepHeading = useRef<HTMLParagraphElement>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousStep = useRef(0);
  const wasRating = useRef(false);
  const who = `${contact.name} (${contact.id})${prompt ? ` after visit ${visitId}` : ''}`;
  const [panelContext, setPanelContext] = useState({ closeVersion, autoOpen });
  if (panelContext.closeVersion !== closeVersion || panelContext.autoOpen !== autoOpen) {
    setPanelContext({ closeVersion, autoOpen });
    if (!autoOpen) setRating(false);
    setOverriding(false);
    setHistory(false);
  }
  const notifyRatingOpen = useEffectEvent(() => onRatingOpenChange?.(true));
  useEffect(() => { if (rating) notifyRatingOpen(); }, [rating]);
  useEffect(() => { if (rating || overriding) form.current?.querySelector<HTMLElement>('input, select')?.focus(); }, [rating, overriding]);
  useEffect(() => {
    if (rating && wasRating.current && previousStep.current !== step) stepHeading.current?.focus();
    previousStep.current = step; wasRating.current = rating;
    return () => { if (advanceTimer.current !== null) clearTimeout(advanceTimer.current); };
  }, [step, rating]);
  function closeRating() { setRating(false); onRatingOpenChange?.(false); }
  function cancel() { if (advanceTimer.current !== null) clearTimeout(advanceTimer.current); closeRating(); onCancel?.(); setOverriding(false); setError(''); origin.current?.focus(); }
  async function post(body: Record<string, unknown>) {
    if (busy || inFlight.current) return;
    inFlight.current = true; onBusy?.(true); setError(''); setNotice('');
    const fingerprint = JSON.stringify(body);
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const response = await fetch('/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idempotencyKey: pending.current.key }) });
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) pending.current = null;
      const result = await readJsonBody<{ error?: string; code?: string }>(response);
      if (response.status === 409 && body.action === 'record_style_observation' && (result.code === 'PT409' || result.error?.includes('Already rated for this visit'))) {
        setNotice('Already rated for this visit'); closeRating(); setDone(true); onComplete?.(); return;
      }
      if (!response.ok) { setError(result.error || 'Not saved. Please try again.'); return; }
      pending.current = null; closeRating(); setOverriding(false);
      if (body.action === 'record_style_observation') setDone(true);
      await onSaved?.(false);
      if (body.action === 'record_style_observation') onComplete?.();
    } catch { setError('Not saved. Check the connection and try again.'); }
    finally { inFlight.current = false; onBusy?.(false); }
  }
  const style = canSeeStyle ? contact.style : undefined;
  const tipKey = style?.override?.style ?? (style && socialStyles.includes(style.state as SocialStyle) ? style.state as SocialStyle : null);
  const rateButton = <button type="button" disabled={busy} className={prompt ? chipPrimaryClass : chipClass} aria-label={`${prompt ? 'Rate' : 'Rate behaviour for'} ${who}`} aria-expanded={rating} onClick={event => { onOpen?.(); onRatingOpenChange?.(true); origin.current = event.currentTarget; setStep(0); setRatings(Array(8).fill(0)); setRating(true); setOverriding(false); setError(''); }}><ClipboardList aria-hidden="true" size={18} className="shrink-0" />{prompt ? 'Rate' : 'Rate behaviour'}</button>;
  const secondary = !prompt && canSeeStyle && contact.styleObservations ? <>
    <button type="button" className={chipClass} aria-label={`Ratings for ${who}`} aria-expanded={history} onClick={() => setHistory(value => !value)}><FileClock aria-hidden="true" size={18} className="shrink-0" />Ratings ({contact.styleObservations.length})</button>
    <button type="button" disabled={busy} className={chipClass} aria-label={`Override style for ${who}`} aria-expanded={overriding} onClick={event => { onOpen?.(); origin.current = event.currentTarget; setOverride(contact.style?.override?.style ?? ''); setReason(''); setOverriding(true); setRating(false); setError(''); }}><Wand aria-hidden="true" size={18} className="shrink-0" />Override style</button>
  </> : null;
  return <div className="min-w-0 space-y-1 break-words">
    {!rating && !prompt && style ? <>
      <p className={`text-xs ${tipKey ? 'text-sf-body' : 'text-sf-muted'}`}>{styleLine(style)}</p>
      {tipKey ? <p className="flex items-start gap-1 text-xs text-sf-muted"><Lightbulb aria-hidden="true" size={16} className="shrink-0 text-sf-warning" />{styleTip(tipKey)}</p> : null}
      {style.override ? <p className="text-xs text-sf-muted">Observed: {style.computedStyle ? styleLabels[style.computedStyle] : 'not enough information'}</p> : null}
    </> : null}
    {!rating && attribution ? <p className="break-all text-xs text-sf-muted">{attribution}</p> : null}
    <div hidden={rating}>{renderActions?.(visitId && !done ? rateButton : null, secondary)}</div>
    {!rating && !prompt && canSeeStyle && history ? <ul aria-label={`Ratings for ${who}`} className="space-y-1 text-xs text-sf-muted">{contact.styleObservations?.map((entry, index) => <li key={`${entry.recordedAt}-${index}`}>
      {accountDate(entry.recordedAt.slice(0, 10))} · {entry.observer} · A {(entry.a.reduce((sum, value) => sum + value, 0) / 4).toFixed(2)} · R {(entry.r.reduce((sum, value) => sum + value, 0) / 4).toFixed(2)}{entry.cues.length ? ` · ${entry.cues.map(cue => cueLabels[cue]).join(', ')}` : ''}
    </li>)}</ul> : null}
    {rating ? <form ref={form} aria-label={`Rate behaviour for ${who}`} className="min-w-0 space-y-3 border-t border-sf-line-soft pb-3 pt-1" onSubmit={event => { event.preventDefault(); const unanswered = ratings.findIndex(value => value === 0); if (unanswered !== -1) { setStep(unanswered); return; } void post({ action: 'record_style_observation', contactId: contact.id, visitId, a: ratings.slice(0, 4), r: ratings.slice(4), cues }); }}>
      <button type="button" disabled={busy} className={contactActionClass} aria-label={`Back to accounts, stop rating ${contact.name}`} onClick={cancel}><ArrowLeft aria-hidden="true" size={18} className="shrink-0" />Back to accounts</button>
      {sequence ? <p className="text-xs text-sf-muted">{sequence}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p ref={stepHeading} tabIndex={-1} className="text-xs font-semibold text-sf-muted">Rate {contact.name} · {step < 8 ? `${step + 1} of 8` : 'last step'}</p>
        <span className="flex items-center gap-2">
        {prompt ? <button type="button" disabled={busy} className={chipClass} aria-label={`Skip rating ${who}`} onClick={() => { setDone(true); closeRating(); onComplete?.(); }}><SkipForward aria-hidden="true" size={18} className="shrink-0" />Skip</button> : null}
        <button type="button" disabled={busy} className={chipClass} aria-label={`Cancel rating for ${who}`} onClick={cancel}>Cancel</button>
        </span>
      </div>
      <div aria-hidden="true" className="h-1 w-full rounded-full bg-sf-line-soft"><div aria-hidden="true" className="h-1 rounded-full bg-sf-brand" style={{ width: `${Math.round(step / 8 * 100)}%` }} /></div>
      {step < 8 ? <>
        <p className="text-xs font-semibold text-sf-muted">{step < 4 ? 'Pace and control' : 'Warmth and focus'}</p>
        <fieldset key={step} disabled={busy} className="min-w-0"><legend className="mb-3 text-lg font-semibold leading-snug text-sf-ink">{behaviours[step].question(contact.name)}</legend>
          <div className="grid gap-2">{[1, 2, 3, 4].map(value => {
            const { strength, phrase, side, iconCount } = ratingChoice(step, value);
            const Icon = behaviours[step].icons[side === 'left' ? 0 : 1];
            const selected = ratings[step] === value;
            const colours = side === 'left'
              ? selected ? 'border-sf-cool bg-sf-cool text-white' : `border-sf-cool-line ${iconCount === 2 ? 'bg-sf-cool-soft' : 'bg-white'} text-sf-cool`
              : selected ? 'border-sf-warm bg-sf-warm text-white' : `border-sf-warm-line ${iconCount === 2 ? 'bg-sf-warm-soft' : 'bg-white'} text-sf-warm`;
            return <label key={value} className={`flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl border px-4 text-left text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sf-brand ${value === 3 ? 'mt-1 ' : ''}${colours}`}>
              <input type="radio" className="sr-only" name={`${prefix}-q${step}`} value={value} checked={ratings[step] === value} onClick={event => {
              if (event.detail > 0 && !busy) {
                if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
                advanceTimer.current = setTimeout(() => setStep(step + 1), 200);
              }
              }} onChange={() => setRatings(previous => previous.map((old, position) => position === step ? value : old))} />
              {selected ? <Check size={18} aria-hidden="true" className="shrink-0" /> : null}
              <span className="min-w-0 flex-1"><strong>{strength}</strong> {phrase}</span>
              <span className="flex shrink-0 gap-0.5" aria-hidden="true"><Icon aria-hidden="true" size={20} strokeWidth={2} className="shrink-0" />{iconCount === 2 ? <Icon aria-hidden="true" size={20} strokeWidth={2} className="shrink-0" /> : null}</span>
            </label>;
          })}</div>
        </fieldset>
      </> : <fieldset disabled={busy} className="min-w-0" aria-label={`They asked for — ${who}`}><legend className="text-sm text-sf-body">They asked for (optional)</legend><div className="grid gap-1">{styleCues.map(cue => <label key={cue} className="flex min-h-11 items-center gap-3 text-sm text-sf-body"><input type="checkbox" aria-label={`${cueLabels[cue]} for ${who}`} checked={cues.includes(cue)} onChange={event => setCues(previous => event.target.checked ? [...previous, cue] : previous.filter(value => value !== cue))} />{cueLabels[cue]}</label>)}</div></fieldset>}
      <div className="flex flex-wrap gap-2">
        {step > 0 ? <button type="button" disabled={busy} className={buttonClass} aria-label={`Back, rating ${who}`} onClick={() => setStep(step - 1)}>Back</button> : null}
        {step < 8 ? <button type="button" disabled={busy || ratings[step] === 0} className={primaryClass} aria-label={`Next, rating ${who}`} onClick={() => setStep(step + 1)}>Next</button> : <button type="submit" disabled={busy} className={primaryClass} aria-label={`Save rating for ${who}`}>Save</button>}
      </div>
    </form> : null}
    {overriding ? <form ref={form} aria-label={`Override style for ${who}`} className="min-w-0 space-y-3" onSubmit={event => { event.preventDefault(); if (reason.trim().length < 3) { setError('Enter a reason with 3–300 characters.'); return; } void post({ action: 'set_style_override', contactId: contact.id, style: override || null, reason: reason.trim() }); }}>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div><label htmlFor={`${prefix}-style`} className="text-sm text-sf-body">Style</label><select id={`${prefix}-style`} aria-label={`Style for ${who}`} className={inputClass} value={override} onChange={event => setOverride(event.target.value as SocialStyle | '')}><option value="">None</option>{socialStyles.map(key => <option key={key} value={key}>{styleLabels[key]}</option>)}</select></div>
        <div><label htmlFor={`${prefix}-reason`} className="text-sm text-sf-body">Reason</label><input id={`${prefix}-reason`} aria-label={`Override reason for ${who}`} required minLength={3} maxLength={300} className={inputClass} value={reason} onChange={event => setReason(event.target.value)} /></div>
      </fieldset>
      <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={primaryClass} aria-label={`Save override for ${who}`}>Save</button><button type="button" disabled={busy} className={buttonClass} aria-label={`Cancel override for ${who}`} onClick={cancel}>Cancel</button></div>
    </form> : null}
    {notice ? <output aria-live="polite" className="inline-flex items-center gap-2 rounded-lg bg-sf-info-soft px-3 py-2 text-sm text-sf-info"><Info aria-hidden="true" size={16} className="shrink-0" />{notice}</output> : null}
    {error ? <p role="alert" className="inline-flex items-center gap-2 rounded-lg border border-sf-danger-line bg-sf-danger-soft px-3 py-2 text-sm text-sf-danger"><CircleAlert aria-hidden="true" size={16} className="shrink-0" />{error}</p> : null}
  </div>;
}
export function assessmentSummary(contact: AppContact) {
  const value = contact.assessment;
  return value ? [value.decisionRole !== 'unknown' ? roleLabels[value.decisionRole] : null,
    value.stance !== 'unknown' ? stanceLabels[value.stance] : null,
    value.influence !== 'unknown' ? `${influenceLabels[value.influence]} influence` : null].filter(Boolean).join(' · ') || 'Role not set' : 'Role not set';
}
export function alertLabel(alert: PowerAlert) {
  return walletPowerAlertLabels[alert];
}

export function accountDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('Sept', 'Sep');
}
export function whoDecidesLine(row: AccountRow): string | null {
  const decisionMakers = row.appContacts.filter(contact => contact.assessment && decidingRoles.includes(contact.assessment.decisionRole)).sort((a, b) => a.name.localeCompare(b.name));
  const blockers = row.appContacts.filter(contact => contact.assessment?.stance === 'blocker' && !decidingRoles.includes(contact.assessment.decisionRole)).sort((a, b) => a.name.localeCompare(b.name));
  const shownDecisionMakers = decisionMakers.slice(0, 2).map(contact => [contact.name,
    contact.assessment && contact.assessment.stance !== 'unknown' ? stanceLabels[contact.assessment.stance] : null,
    contact.style?.override ? styleLabels[contact.style.override.style] : contact.style?.computedStyle ? styleLabels[contact.style.computedStyle] : null,
    contact.lastMetOn ? `met ${accountDate(contact.lastMetOn)}` : 'not met'].filter(Boolean).join(' · '));
  if (decisionMakers.length > 2) shownDecisionMakers.push(`+${decisionMakers.length - 2} more`);
  const parts = shownDecisionMakers.length ? [`Decides: ${shownDecisionMakers.join('; ')}`] : [];
  if (blockers.length) parts.push(`Blocking: ${[...blockers.slice(0, 2).map(contact => contact.name), ...(blockers.length > 2 ? [`+${blockers.length - 2} more`] : [])].join(', ')}`);
  return parts.length ? parts.join(' | ') : null;
}
export function addAccountDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}
export function visitChip(row: AccountRow, today: string) {
  if (row.nextVisitOn) return row.nextVisitOn <= today
    ? { text: `Visit overdue · due ${accountDate(row.nextVisitOn)}`, className: 'bg-sf-danger-soft text-sf-danger', icon: CalendarX }
    : { text: `Next visit ${accountDate(row.nextVisitOn)}`, className: 'bg-sf-soft-2 text-sf-label', icon: CalendarClock };
  return !row.lastVisit ? { text: 'Never visited', className: 'bg-sf-warning-soft text-sf-warning', icon: CalendarPlus } : null;
}
export function stanceTone(stance: ContactAssessment['stance']): 'success' | 'neutral' | 'warning' | 'danger' | null {
  return ({ champion: 'success', supporter: 'success', neutral: 'neutral', sceptical: 'warning', blocker: 'danger', unknown: null } as const)[stance];
}
const summaryChipClass = 'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold';
const neutralToneClass = 'border-sf-line bg-sf-soft-2 text-sf-label';
const stanceToneClasses = {
  success: 'border-sf-success-line bg-sf-success-soft text-sf-success',
  neutral: neutralToneClass,
  warning: 'border-sf-warning-line bg-sf-warning-soft text-sf-warning',
  danger: 'border-sf-danger-line bg-sf-danger-soft text-sf-danger',
};
function PowerMapSummary({ contact }: { contact: AppContact }) {
  const role = contact.assessment?.decisionRole ?? 'unknown';
  const stance = contact.assessment?.stance ?? 'unknown';
  const influence = contact.assessment?.influence ?? 'unknown';
  const tone = stanceTone(stance);
  const RoleIcon = role === 'final_approver' ? Crown : User;
  const StanceIcon = stance === 'champion' || stance === 'supporter' ? ThumbsUp : stance === 'sceptical' ? CircleQuestionMark : stance === 'blocker' ? Ban : null;
  return <div className="flex flex-wrap gap-1.5">
    <span className={`${summaryChipClass} ${role === 'final_approver' ? 'border-sf-accent-line bg-sf-accent-soft text-sf-brand' : neutralToneClass}`}>
      {role !== 'unknown' ? <RoleIcon aria-hidden="true" size={16} className="shrink-0" /> : null}{role === 'unknown' ? 'Role not set' : roleLabels[role]}
    </span>
    {tone ? <span className={`${summaryChipClass} ${stanceToneClasses[tone]}`}>{StanceIcon ? <StanceIcon aria-hidden="true" size={16} className="shrink-0" /> : null}{stanceLabels[stance]}</span> : null}
    {influence !== 'unknown' ? <span className={`${summaryChipClass} ${neutralToneClass}`}><Signal aria-hidden="true" size={16} className="shrink-0" />{influenceLabels[influence]} influence</span> : null}
    <span className="inline-flex items-center gap-1 text-xs text-sf-muted"><CalendarCheck aria-hidden="true" size={16} className="shrink-0" />{contact.lastMetOn ? `Last met ${accountDate(contact.lastMetOn)}` : 'Not met yet'}</span>
  </div>;
}
export function classChip(row: AccountRow) {
  const value = row.class;
  if (!value || !['A', 'B', 'below_b'].includes(value.state) || value.monthlyPaise === null || !/^-?\d+$/.test(value.monthlyPaise)) return null;
  const from = new Date(`${value.window?.from}T00:00:00Z`);
  const to = new Date(`${value.window?.to}T00:00:00Z`);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from.toISOString().slice(0, 10) !== value.window.from || to.toISOString().slice(0, 10) !== value.window.to || from > to) return null;
  const paise = BigInt(value.monthlyPaise);
  const zero = BigInt(0), ten = BigInt(10), lakhPaise = BigInt(10000000), thousandPaise = BigInt(100000);
  const magnitude = paise < zero ? -paise : paise;
  const divisor = magnitude >= lakhPaise ? lakhPaise : magnitude >= thousandPaise ? thousandPaise : BigInt(100);
  const suffix = divisor === lakhPaise ? ' L' : divisor === thousandPaise ? ' K' : '';
  // Round the display to one decimal with integer arithmetic; keep the source paise exact.
  const tenths = (magnitude * ten + divisor / BigInt(2)) / divisor;
  const formatted = `${paise < zero ? '-' : ''}${new Intl.NumberFormat('en-IN').format(tenths / ten)}${tenths % ten ? `.${tenths % ten}` : ''}${suffix}`;
  const month = (date: Date) => date.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }).replace(/^Sept$/, 'Sep');
  const title = `${value.state} · ₹${formatted} a month, ${month(from)}–${month(to)}`;
  return {
    text: value.state === 'below_b' ? 'Below B' : value.state, title,
    className: value.state === 'A' ? 'rounded-full bg-sf-brand px-2 py-1 font-semibold text-sf-soft-0' : value.state === 'B' ? 'rounded-full border border-sf-brand px-2 py-1 font-semibold text-sf-brand' : 'rounded-full bg-sf-soft-0 px-2 py-1 text-sf-muted',
  };
}
export function accountClassesNote(rows: AccountRow[]) {
  const value = rows.find(row => row.class?.state === 'not_available')?.class;
  if (!value) return null;
  const month = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }).replace(/^Sept$/, 'Sep');
  return `Account classes appear once full Tally sales for ${month(value.window.from)}–${month(value.window.to)} are imported.`;
}
export function accountMetaLine(row: AccountRow, mode: Mode) {
  return [row.city, row.owner?.territoryName, mode === 'all' ? row.owner?.email : null,
    row.lastVisit ? `Last visit ${accountDate(row.lastVisit.visitedOn)} · ${outcomes[row.lastVisit.outcome]}${row.lastVisit.metContacts?.length ? ` · with ${row.lastVisit.metContacts.slice(0, 2).map(contact => contact.name).join(', ')}${row.lastVisit.metContacts.length > 2 ? ` +${row.lastVisit.metContacts.length - 2}` : ''}` : ''}` : null,
    row.lastOrderOn ? `Last order ${accountDate(row.lastOrderOn)}` : null,
    row.class?.state === 'not_linked' ? 'Not linked to Tally sales' : null].filter(Boolean).join(' · ');
}
type ContactCallbacks = { busy?: boolean; onSaved?: (duplicatePhone: boolean, erased?: boolean) => Promise<unknown>; onConflict?: () => Promise<void>; onBusy?: (busy: boolean) => void };
type ContactActions = { renderActions?: (addContact: ReactNode) => ReactNode; canSeePowerMap?: boolean; canEraseContacts?: boolean; actorEmail?: string; ratingContactId?: string; onRatingFocus?: (contactId: string | null) => void };
function AppContacts({ row, today, actorEmail, ratingContactId, onRatingFocus, busy = false, onSaved, onConflict, onBusy, renderActions, canSeePowerMap = false, canEraseContacts = false }: { row: AccountRow; today: string } & ContactCallbacks & ContactActions) {
  const [contactsExpanded, setContactsExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState<Record<string, boolean>>({});
  const [closeSocialVersion, setCloseSocialVersion] = useState(0);
  const contactsId = useId();
  const [editing, setEditing] = useState<AccountRow['appContacts'][number] | 'new' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [erasing, setErasing] = useState<string | null>(null);
  const [eraseReason, setEraseReason] = useState('');
  const [assessing, setAssessing] = useState<string | null>(null);
  const [decisionRole, setDecisionRole] = useState<keyof typeof walletCurrentRoleLabels>('unknown');
  const [legacyRoleLabel, setLegacyRoleLabel] = useState<string | null>(null);
  const [sharesInsideInfo, setSharesInsideInfo] = useState(false);
  const [stance, setStance] = useState<ContactAssessment['stance']>('unknown');
  const [influence, setInfluence] = useState<ContactAssessment['influence']>('unknown');
  const [reason, setReason] = useState('');
  const [name, setName] = useState('');
  const [businessRole, setBusinessRole] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const prefix = useId();
  const form = useRef<HTMLFormElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlight = useRef(false);
  useEffect(() => { if (editing) form.current?.querySelector<HTMLInputElement>('input')?.focus(); }, [editing]);
  function open(contact: AccountRow['appContacts'][number] | 'new', button: HTMLButtonElement) {
    setCloseSocialVersion(value => value + 1);
    origin.current = button;
    setEditing(contact); setRemoving(null); setErasing(null); setAssessing(null); setError('');
    setName(contact === 'new' ? '' : contact.name);
    setBusinessRole(contact === 'new' ? '' : contact.businessRole ?? '');
    setPhone(contact === 'new' ? '' : contact.phone ?? '');
    setEmail(contact === 'new' ? '' : contact.email ?? '');
  }
  function cancel() { setEditing(null); setRemoving(null); setErasing(null); setAssessing(null); setError(''); origin.current?.focus(); }
  async function post(body: Record<string, unknown>) {
    if (inFlight.current || busy) return;
    inFlight.current = true; onBusy?.(true); setError('');
    const fingerprint = JSON.stringify(body);
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const response = await fetch('/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idempotencyKey: pending.current.key }) });
      if (response.status === 409) { pending.current = null; setEditing(null); setRemoving(null); setErasing(null); setAssessing(null); await onConflict?.(); return; }
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) pending.current = null;
      const result = await readJsonBody<{ error?: string; duplicatePhone?: boolean }>(response);
      if (!response.ok) {
        setError(result.error || 'Not saved. Please try again.'); return;
      }
      pending.current = null; setEditing(null); setRemoving(null); setErasing(null); setAssessing(null);
      await onSaved?.(result.duplicatePhone === true, body.action === 'erase_contact');
    } catch { setError('Not saved. Check the connection and try again.'); }
    finally { inFlight.current = false; onBusy?.(false); }
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    if (name.trim().length < 2) { setError('Enter a contact name with at least 2 characters.'); return; }
    void post({ ...(editing === 'new' ? { action: 'add_contact', customerId: row.id } : { action: 'update_contact', contactId: editing.id, expectedVersion: editing.version }), name: name.trim(), businessRole: businessRole.trim() || null, phone: phone.trim() || null, email: email.trim() || null });
  }
  const accountLabel = `${row.name} (${row.id})`;
  const contacts = row.appContacts ?? [];
  const moreCount = Math.max(0, contacts.length - 2);
  const addContact = <button type="button" disabled={busy} className={actionClass} aria-label={`Add contact for ${row.name}`} aria-expanded={editing === 'new'} onClick={event => open('new', event.currentTarget)}><UserPlus aria-hidden="true" size={18} className="shrink-0" />Add contact</button>;
  const contactForm = editing ? <form ref={form} aria-label={`${editing === 'new' ? 'Add contact' : `Edit ${editing.name}`} for ${accountLabel}`} onSubmit={submit} className="space-y-3 border-t border-sf-line-soft pt-4">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div><label htmlFor={`${prefix}-name`} className="text-sm text-sf-body">Name</label><input id={`${prefix}-name`} aria-label={`Contact name for ${accountLabel}`} required minLength={2} maxLength={120} value={name} onChange={event => setName(event.target.value)} className={inputClass} /></div>
        <div><label htmlFor={`${prefix}-role`} className="text-sm text-sf-body">Role</label><input id={`${prefix}-role`} aria-label={`Contact role for ${accountLabel}`} maxLength={80} placeholder="e.g. Lab head, Purchase" value={businessRole} onChange={event => setBusinessRole(event.target.value)} className={inputClass} /></div>
        <div><label htmlFor={`${prefix}-phone`} className="text-sm text-sf-body">Phone</label><input id={`${prefix}-phone`} aria-label={`Contact phone for ${accountLabel}`} type="tel" maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} className={inputClass} /></div>
        <div><label htmlFor={`${prefix}-email`} className="text-sm text-sf-body">Email</label><input id={`${prefix}-email`} aria-label={`Contact email for ${accountLabel}`} type="email" maxLength={160} value={email} onChange={event => setEmail(event.target.value)} className={inputClass} /></div>
      </fieldset>
      <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={primaryClass} aria-label={`Save contact for ${accountLabel}`}>{busy ? 'Saving…' : 'Save'}</button><button type="button" disabled={busy} className={buttonClass} aria-label={`Cancel contact for ${accountLabel}`} onClick={cancel}>Cancel</button></div>
    </form> : null;
  return <>
    <div id={contactsId} className="space-y-2">
    {!contacts.length ? <p className="text-xs text-sf-muted">No contacts yet</p> : null}
    {(contactsExpanded ? contacts : contacts.slice(0, 2)).map(contact => <div key={contact.id} hidden={!!ratingContactId && ratingContactId !== contact.id} className="min-w-0 space-y-2 rounded-lg border border-sf-line-soft bg-white/60 p-3">
      <p className="font-semibold text-sf-body [overflow-wrap:anywhere]">{contact.name}{contact.businessRole ? ` · ${contact.businessRole}` : ''}</p>
      <div hidden={!!ratingContactId}>
      <p className="flex flex-wrap items-center gap-x-2 break-words text-sm text-sf-body">{contact.phone ? <a className="inline-flex min-h-11 items-center gap-1 text-sf-brand" href={`tel:${contact.phone.replace(/\D/g, '')}`} aria-label={`Call ${contact.name} for ${accountLabel}`}><Phone aria-hidden="true" size={16} className="shrink-0" />{contact.phone}</a> : null}
        {contact.email ? <a className="inline-flex min-h-11 max-w-full items-center gap-1 break-all text-sf-brand" href={`mailto:${contact.email}`} aria-label={`Email ${contact.name} for ${accountLabel}`}><Mail aria-hidden="true" size={16} className="shrink-0" /><span className="min-w-0">{contact.email}</span></a> : null}
      </p>
      {canSeePowerMap ? <PowerMapSummary contact={contact} /> : null}
      </div>
      <ContactSocial key={`${contact.id}-${row.lastVisit?.id ?? 'unvisited'}`} attribution={<span>added by {contact.addedBy}</span>}
        onRatingOpenChange={open => onRatingFocus?.(open ? contact.id : null)}
        closeVersion={closeSocialVersion} onOpen={() => { setEditing(null); setRemoving(null); setErasing(null); setAssessing(null); setError(''); }}
        renderActions={(rateButton, secondary) => <>
        <div className="flex flex-wrap gap-2">
        {rateButton}
        {canSeePowerMap ? <button type="button" disabled={busy} className={chipClass} aria-label={`Set role for ${contact.name}`} aria-expanded={assessing === contact.id} onClick={event => {
          setCloseSocialVersion(value => value + 1);
          origin.current = event.currentTarget; setAssessing(contact.id); setEditing(null); setRemoving(null); setErasing(null); setError('');
          const latestRole = contact.assessment?.decisionRole ?? 'unknown';
          setDecisionRole(isCurrentRole(latestRole) ? latestRole : 'unknown'); setLegacyRoleLabel(isCurrentRole(latestRole) ? null : roleLabels[latestRole]); setSharesInsideInfo(contact.assessment?.sharesInsideInfo === true); setStance(contact.assessment?.stance ?? 'unknown'); setInfluence(contact.assessment?.influence ?? 'unknown'); setReason(contact.assessment?.reason ?? '');
        }}><Network aria-hidden="true" size={18} className="shrink-0" />Set role</button> : null}
        {contact.canEdit ? <button type="button" disabled={busy} className={chipClass} aria-label={`Edit ${contact.name}`} onClick={event => open(contact, event.currentTarget)}><Pencil aria-hidden="true" size={18} className="shrink-0" />Edit</button> : null}
        {secondary || contact.canEdit ? <button type="button" className={chipClass} aria-label={`More actions for ${contact.name}`} aria-expanded={!!moreOpen[contact.id]} aria-controls={`${prefix}-${contact.id}-actions`} onClick={() => setMoreOpen(previous => ({ ...previous, [contact.id]: !previous[contact.id] }))}><Ellipsis aria-hidden="true" size={18} className="shrink-0" />More<ChevronDown aria-hidden="true" size={18} className={`shrink-0 ${moreOpen[contact.id] ? 'rotate-180' : ''}`} /></button> : null}
        </div>
        {moreOpen[contact.id] ? <div id={`${prefix}-${contact.id}-actions`} className="flex flex-wrap gap-2">
          {secondary}
          {contact.canEdit ? <button type="button" disabled={busy} className={chipDangerClass} aria-label={`Remove ${contact.name}`} onClick={event => { setCloseSocialVersion(value => value + 1); origin.current = event.currentTarget; setRemoving(contact.id); setErasing(null); setEditing(null); setAssessing(null); setError(''); }}><Trash2 aria-hidden="true" size={18} className="shrink-0" />Remove</button> : null}
        </div> : null}
        </>} contact={contact} canSeeStyle={row.canSeeStyle} busy={busy} onBusy={onBusy} onSaved={onSaved}
        visitId={row.lastVisit?.id && row.lastVisit.visitedBy === actorEmail && row.lastVisit.visitedOn >= addAccountDays(today, -30) && row.lastVisit.visitedOn <= today && row.lastVisit.metContacts.some(met => met.id === contact.id) ? row.lastVisit.id : undefined} />
      {canSeePowerMap && assessing === contact.id ? <form aria-label={`Set role for ${contact.name} at ${accountLabel}`} onSubmit={event => { event.preventDefault(); void post({ action: 'set_assessment', contactId: contact.id, decisionRole, stance, influence, sharesInsideInfo, reason: reason.trim() || null }); }} className="min-w-0 space-y-3 border-t border-sf-line-soft py-3">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <div><label htmlFor={`${prefix}-decision`} className="text-sm text-sf-body">Decision role</label><select id={`${prefix}-decision`} aria-label={`Decision role for ${contact.name} at ${accountLabel}`} value={decisionRole} aria-describedby={`${prefix}-decision-meaning`} onChange={event => setDecisionRole(event.target.value as keyof typeof walletCurrentRoleLabels)} className={inputClass}>{Object.entries(walletCurrentRoleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <p id={`${prefix}-decision-meaning`} className="mt-1 text-xs text-sf-muted">{walletRoleMeanings[decisionRole]}</p>
            {legacyRoleLabel ? <p className="mt-1 text-xs text-sf-muted">Old role: {legacyRoleLabel}. Choose the new role.</p> : null}</div>
          <div><label htmlFor={`${prefix}-stance`} className="text-sm text-sf-body">Stance</label><select id={`${prefix}-stance`} aria-label={`Stance for ${contact.name} at ${accountLabel}`} value={stance} aria-describedby={`${prefix}-stance-meaning`} onChange={event => setStance(event.target.value as ContactAssessment['stance'])} className={inputClass}>{Object.entries(stanceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <p id={`${prefix}-stance-meaning`} className="mt-1 text-xs text-sf-muted">{walletStanceMeanings[stance]}</p></div>
          <div><label htmlFor={`${prefix}-influence`} className="text-sm text-sf-body">Influence</label><select id={`${prefix}-influence`} aria-label={`Influence for ${contact.name} at ${accountLabel}`} value={influence} onChange={event => setInfluence(event.target.value as ContactAssessment['influence'])} className={inputClass}>{Object.entries(influenceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <label className="flex min-h-11 items-center gap-2 text-sm text-sf-body"><input type="checkbox" checked={sharesInsideInfo} onChange={event => setSharesInsideInfo(event.target.checked)} className="size-5 shrink-0" />Shares inside information with us</label>
          <div><label htmlFor={`${prefix}-reason`} className="text-sm text-sf-body">Reason</label><input id={`${prefix}-reason`} aria-label={`Reason for ${contact.name} at ${accountLabel}`} maxLength={300} placeholder="Business reason, e.g. chose competitor in tender" value={reason} onChange={event => setReason(event.target.value)} className={inputClass} /></div>
        </fieldset>
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={primaryClass} aria-label={`Save role for ${contact.name} at ${accountLabel}`}>{busy ? 'Saving…' : 'Save'}</button><button type="button" disabled={busy} className={buttonClass} aria-label={`Cancel role for ${contact.name} at ${accountLabel}`} onClick={cancel}>Cancel</button></div>
      </form> : null}
      {contact.canEdit && removing === contact.id ? <p className="flex flex-wrap items-center gap-x-2 text-sm text-sf-body"><span>Remove {contact.name}?</span><button type="button" disabled={busy} className={chipDangerClass} aria-label={`Confirm remove ${contact.name} for ${accountLabel}`} onClick={() => void post({ action: 'remove_contact', contactId: contact.id, expectedVersion: contact.version })}><Trash2 aria-hidden="true" size={18} className="shrink-0" />Remove</button><button type="button" disabled={busy} className={chipClass} aria-label={`Keep ${contact.name} for ${accountLabel}`} onClick={cancel}>Keep</button>{canEraseContacts ? <button type="button" disabled={busy} className={chipDangerClass} aria-label={`Erase personal data of ${contact.name} for ${accountLabel}`} onClick={() => { setErasing(contact.id); setRemoving(null); setEditing(null); setAssessing(null); setEraseReason(''); setError(''); }}><ShieldX aria-hidden="true" size={18} className="shrink-0" />Erase personal data</button> : null}</p> : null}
      {contact.canEdit && erasing === contact.id ? <form noValidate aria-label={`Erase ${contact.name} at ${accountLabel}`} onSubmit={event => { event.preventDefault(); if (eraseReason.trim().length < 3) { setError('Enter a reason with at least 3 characters.'); return; } void post({ action: 'erase_contact', contactId: contact.id, reason: eraseReason.trim() }); }} className="min-w-0 space-y-3 border-t border-sf-line-soft py-3">
        <p className="text-sm text-sf-body">Replaces the name, role, phone and email with &quot;Erased contact&quot; and clears role and style reasons. Visits and ratings stay, without personal details. This can&apos;t be undone. Use it only when the person asks to be erased.</p>
        <div><label htmlFor={`${prefix}-erase-reason`} className="text-sm text-sf-body">Reason (checked, not stored)</label><input id={`${prefix}-erase-reason`} aria-label={`Erasure reason for ${contact.name} at ${accountLabel}`} required minLength={3} maxLength={300} placeholder="e.g. Erasure request by phone" value={eraseReason} onChange={event => setEraseReason(event.target.value)} className={inputClass} /></div>
        {error ? <p role="alert" className="inline-flex items-center gap-2 rounded-lg border border-sf-danger-line bg-sf-danger-soft px-3 py-2 text-sm text-sf-danger"><CircleAlert aria-hidden="true" size={16} className="shrink-0" />{error}</p> : null}
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={dangerClass} aria-label={`Erase permanently ${contact.name} for ${accountLabel}`}>Erase permanently</button><button type="button" disabled={busy} className={buttonClass} aria-label={`Cancel erase ${contact.name} for ${accountLabel}`} onClick={cancel}>Cancel</button></div>
      </form> : null}
      {editing !== 'new' && editing?.id === contact.id ? contactForm : null}
    </div>)}
    </div>
    <div hidden={!!ratingContactId}>
    {row.tallyLedgerState === 'no_ledger' ? <p className="mt-2 inline-flex items-center gap-1 rounded-lg bg-sf-info-soft px-2 py-1 text-xs text-sf-info"><Info aria-hidden="true" size={16} />Not yet linked to Tally · visits available</p> : null}
    {moreCount ? <button type="button" className="min-h-11 text-sm font-semibold text-sf-brand" aria-label={`${contactsExpanded ? 'Hide' : `${moreCount} more`} contacts for ${row.name}`} aria-expanded={contactsExpanded} aria-controls={contactsId} onClick={() => setContactsExpanded(value => !value)}>{contactsExpanded ? 'Hide' : `+${moreCount} more`}</button> : null}
    {renderActions ? renderActions(addContact) : <div className="mt-3 flex flex-wrap gap-2">{addContact}</div>}
    {editing === 'new' ? contactForm : null}
    {error && !erasing ? <p role="alert" className="inline-flex items-center gap-2 rounded-lg border border-sf-danger-line bg-sf-danger-soft px-3 py-2 text-sm text-sf-danger"><CircleAlert aria-hidden="true" size={16} className="shrink-0" />{error}</p> : null}
    </div>
  </>;
}
function PowerSummary({ row, canSeePowerMap }: { row: AccountRow; canSeePowerMap: boolean }) {
  return <>
  {canSeePowerMap && row.powerAlerts?.length ? <div className="mt-2 flex flex-wrap gap-2">{row.powerAlerts.map(alert => {
    const Icon = alert === 'no_decision_maker' ? Crown : alert === 'decision_maker_not_met' ? CalendarX : alert === 'influential_unknown' ? CircleQuestionMark : alert === 'no_influential_supporter' ? Users : Ban;
    return <span key={alert} className={`${summaryChipClass} max-w-full ${alert === 'influential_blocker' ? stanceToneClasses.danger : stanceToneClasses.warning}`}><Icon aria-hidden="true" size={16} className="shrink-0" />{alertLabel(alert)}</span>;
  })}</div> : null}
  {canSeePowerMap && whoDecidesLine(row) ? <p className="mt-2 flex items-center gap-1 break-words text-sm text-sf-body"><Crown aria-hidden="true" size={16} className="shrink-0 text-sf-brand" /><span className="min-w-0">{whoDecidesLine(row)}</span></p> : null}
  </>;
}
function LocationLine({ row }: { row: AccountRow }) {
  return <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-sf-body">{row.location?.precision === 'pin' ? <><span className="inline-flex items-center gap-1"><MapPin aria-hidden="true" size={16} className="shrink-0 text-sf-success" />Pin set</span>{!isInsideMarketArea(Number(row.location.latitude), Number(row.location.longitude)) ? <span className={`${summaryChipClass} ${stanceToneClasses.warning}`}><MapPinOff aria-hidden="true" size={16} className="shrink-0" /> · outside market area</span> : null}<a className="inline-flex min-h-11 items-center gap-1 font-semibold text-sf-brand" href={`https://www.google.com/maps?q=${row.location.latitude},${row.location.longitude}`} target="_blank" rel="noopener" aria-label={`Open map for ${row.name} (${row.id})`}><MapIcon aria-hidden="true" size={16} className="shrink-0" />Open map</a></> : <span className="inline-flex items-center gap-1 text-sf-muted"><MapPin aria-hidden="true" size={16} className={`shrink-0 ${row.location?.precision === 'town' ? 'text-sf-muted' : 'text-sf-faint'}`} />{row.location?.precision === 'town' ? `Town: ${row.location.town}` : 'No location'}</span>}</p>;
}

export function AccountDetails({ row, mode, today, renderActions, ratingContactId, canSeePowerMap = false, canEraseContacts, ...contactCallbacks }: { row: AccountRow; mode: Mode; today: string } & ContactCallbacks & ContactActions) {
  const chip = visitChip(row, today);
  const accountClass = classChip(row);
  return <>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 tabIndex={-1} className="min-w-0 flex-1 break-words font-bold text-sf-strong">{row.name}</h3>
      {!ratingContactId && accountClass ? <span title={accountClass.title} aria-label={accountClass.title} className={`max-w-full shrink-0 text-xs ${accountClass.className}`}>{accountClass.text}</span> : null}
      {!ratingContactId && chip ? <span className={`inline-flex items-center gap-1 max-w-full shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${chip.className}`}><chip.icon aria-hidden="true" size={16} className="shrink-0" />{chip.text}</span> : null}
    </div>
    <p className="mt-2 break-words text-xs text-sf-muted">{accountMetaLine(row, mode)}</p>
    <div hidden={!!ratingContactId}>
    <PowerSummary row={row} canSeePowerMap={canSeePowerMap} />
    <LocationLine row={row} />
    </div>
    <div className="mt-2 min-w-0">
      <AppContacts row={row} today={today} ratingContactId={ratingContactId} canSeePowerMap={canSeePowerMap} canEraseContacts={canEraseContacts} renderActions={renderActions} {...contactCallbacks} />
      {canSeePowerMap && !ratingContactId ? <Suspense fallback={<p className="text-xs text-sf-muted">Loading influence…</p>}><PowerMapInfluence key={row.id} customerId={row.id} customerName={row.name} refreshOn={row.appContacts} busy={contactCallbacks.busy} onBusy={contactCallbacks.onBusy} /></Suspense> : null}
    </div>
  </>;
}

type AccountsView = 'accounts' | 'links' | 'wallet' | 'my-actions' | 'instrument-signals';
const classFilterLabels: Record<string, string> = { A: 'A', B: 'B', below_b: 'Below B', not_available: 'Not available', not_linked: 'Not linked' };

/** True from 1024 px, where the lab page is a side panel instead of a full-screen page. */
function useWideScreen() {
  return useSyncExternalStore(
    callback => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const query = window.matchMedia('(min-width: 1024px)');
      query.addEventListener('change', callback);
      return () => query.removeEventListener('change', callback);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches,
    () => false,
  );
}

/** One compact line for a list row: town, class, then the next or last visit. */
export function accountRowLine(row: AccountRow, today: string) {
  const lead = [row.city ?? row.location?.town ?? null, classChip(row) ? `Class ${classChip(row)?.text}` : null].filter(Boolean).join(' · ');
  const visit = visitChip(row, today)?.text ?? (row.lastVisit ? `Last visit ${accountDate(row.lastVisit.visitedOn)}` : null);
  return { lead, visit, overdue: !!row.nextVisitOn && row.nextVisitOn <= today };
}

function AccountPeople({ row, today, ratingContactId, canSeePowerMap = false, canEraseContacts, ...contactCallbacks }: { row: AccountRow; today: string } & ContactCallbacks & ContactActions) {
  return <>
    <div hidden={!!ratingContactId}><PowerSummary row={row} canSeePowerMap={canSeePowerMap} /></div>
    <div className="mt-2 min-w-0">
      <AppContacts row={row} today={today} ratingContactId={ratingContactId} canSeePowerMap={canSeePowerMap} canEraseContacts={canEraseContacts} {...contactCallbacks} />
      {canSeePowerMap && !ratingContactId ? <Suspense fallback={<p className="text-xs text-sf-muted">Loading influence…</p>}><PowerMapInfluence key={row.id} customerId={row.id} customerName={row.name} refreshOn={row.appContacts} busy={contactCallbacks.busy} onBusy={contactCallbacks.onBusy} /></Suspense> : null}
    </div>
  </>;
}

function AccountVisits({ row }: { row: AccountRow }) {
  // TODO: no visit-history component exists yet; this shows only what the account row carries (the last visit).
  const last = row.lastVisit;
  return <div className="space-y-2 text-sm text-sf-body">
    {last ? <>
      <p className="font-semibold">Last visit {accountDate(last.visitedOn)} · {outcomes[last.outcome]}</p>
      <p className="text-xs text-sf-muted">Logged by {last.visitedBy}{last.metContacts?.length ? ` · with ${last.metContacts.map(contact => contact.name).join(', ')}` : ''}</p>
      {last.note ? <p className="break-words">{last.note}</p> : null}
    </> : <p className="text-sf-muted">No visits logged yet.</p>}
    {row.nextVisitOn ? <p className="text-xs text-sf-muted">Next visit {accountDate(row.nextVisitOn)}</p> : null}
  </div>;
}

/** Managers start on All accounts; field staff start on the accounts assigned to them. */
export function AccountsWorkspace({ defaultMode = 'mine', initialView, initialCustomerId, initialWalletView, onOpenOrder, onNewOrder }: { defaultMode?: Mode; initialView?: 'my-actions' | 'wallet' | 'map' | 'links' | 'prospects' | 'instruments' | 'instrument-signals'; initialCustomerId?: string; initialWalletView?: 'actions_due'; onOpenOrder?: (order: { orderId: string; orderNumber: string }) => void; onNewOrder?: (customerId: string) => void } = {}) {
  const [view, setView] = useState<AccountsView>(initialView === 'my-actions' || initialView === 'wallet' || initialView === 'links' || initialView === 'instrument-signals' ? initialView : 'accounts');
  const [viewMode, setViewMode] = useState<'list' | 'map'>(initialView === 'map' ? 'map' : 'list');
  const [notBuying, setNotBuying] = useState(initialView === 'prospects');
  const [mapWalletCustomerId, setMapWalletCustomerId] = useState<string>();
  const [labId, setLabId] = useState<string | null>(initialView === 'instruments' && initialCustomerId ? initialCustomerId : null);
  const [labTab, setLabTab] = useState<LabTabId>(initialView === 'instruments' ? 'instruments' : 'overview');
  const [labSnapshot, setLabSnapshot] = useState<AccountRow | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const wide = useWideScreen();
  const labRef = useRef<HTMLElement | null>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const addCustomerButton = useRef<HTMLButtonElement>(null);
  const restoreAddCustomerFocus = useRef(false);
  useEffect(() => {
    if (!addingCustomer && restoreAddCustomerFocus.current) {
      restoreAddCustomerFocus.current = false;
      const add = addCustomerButton.current;
      (add && add.offsetParent !== null ? add : moreButton.current)?.focus();
    }
  }, [addingCustomer]);
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [owner, setOwner] = useState('');
  const [territory, setTerritory] = useState('');
  const [accountClass, setAccountClass] = useState('');
  const [powerAlert, setPowerAlert] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  useSearchUsage('accounts', search, loading || !data ? null : data.page.total);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState<{ id: string; kind: FormKind } | null>(null);
  const [ratingFocus, setRatingFocus] = useState<{ accountId: string; contactId: string } | null>(null);
  const [visitPrompts, setVisitPrompts] = useState<Record<string, { visitId: string; contacts: AppContact[]; total: number }>>({});
  const cards = useRef(new Map<string, HTMLLIElement>());
  const ratingOrigin = useRef<HTMLElement | null>(null);
  const previousRatingFocus = useRef<typeof ratingFocus>(null);
  useEffect(() => {
    const previous = previousRatingFocus.current;
    if (ratingFocus || previous) labRef.current?.scrollTo?.({ top: 0 });
    if (!ratingFocus && previous) {
      const opener = ratingOrigin.current;
      if (opener?.isConnected && !opener.closest('[hidden]')) opener.focus({ preventScroll: true });
      else labRef.current?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
    }
    previousRatingFocus.current = ratingFocus;
  }, [ratingFocus]);
  function focusRating(accountId: string, contactId: string | null) {
    if (contactId) {
      if (!ratingFocus) {
        const contact = data?.accounts.find(row => row.id === accountId)?.appContacts.find(person => person.id === contactId);
        ratingOrigin.current = Array.from(labRef.current?.querySelectorAll('button') ?? [])
          .find(button => button.getAttribute('aria-label') === `Rate behaviour for ${contact?.name} (${contactId})`) ?? null;
      }
      setOpen(null);
      setLabId(accountId); setLabTab('people');
      setRatingFocus(current => current?.accountId === accountId && current.contactId === contactId ? current : { accountId, contactId });
    } else setRatingFocus(null);
  }
  function finishVisitRating(accountId: string, cancelQueue = false) {
    const queue = visitPrompts[accountId];
    const contacts = cancelQueue ? [] : queue.contacts.slice(1);
    setVisitPrompts(current => {
      const next = { ...current };
      if (contacts.length) next[accountId] = { ...queue, contacts };
      else delete next[accountId];
      return next;
    });
    if (contacts.length) focusRating(accountId, contacts[0].id);
    else { setRatingFocus(null); if (!cancelQueue) setNotice('Saved.'); }
  }
  const [busy, setBusy] = useState(false);
  const origin = useRef<HTMLButtonElement | null>(null);
  const request = useRef(0);
  const prefix = useId();
  const load = useCallback(async (signal?: AbortSignal) => {
    const current = ++request.current;
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ scope: mode, page: String(page) });
      if (search) params.set('search', search);
      if (accountClass) params.set('class', accountClass);
      if (powerAlert) params.set('alert', powerAlert);
      if (mode === 'all') {
        if (owner) params.set('owner', owner);
        if (territory) params.set('territory', territory);
      }
      const response = await fetch(`/api/accounts?${params}`, { cache: 'no-store', signal });
      const body = await readJsonBody<AccountsResponse & { error?: string }>(response);
      if (!response.ok) throw new Error(body.error || 'Accounts could not be loaded. Please try again.');
      if (current !== request.current || signal?.aborted) return null;
      const normalized = withAccountContacts(body);
      setData(normalized);
      return normalized;
    } catch (cause) {
      if (current === request.current && !signal?.aborted) setError(cause instanceof Error ? cause.message : 'Accounts could not be loaded. Please try again.');
      return null;
    } finally { if (current === request.current && !signal?.aborted) setLoading(false); }
  }, [mode, page, search, owner, territory, accountClass, powerAlert]);
  useEffect(() => {
    if (query === search) return;
    const timer = setTimeout(() => { setSearch(query); setPage(1); setOpen(null); }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);
  function changeMode(next: Mode) { setMode(next); setPage(1); setOpen(null); }
  function cancel() { setOpen(null); (origin.current?.isConnected ? origin.current : labRef.current?.querySelector<HTMLElement>('h3'))?.focus(); }
  async function saved(keepOpen: boolean) {
    if (!keepOpen) setOpen(null);
    setNotice('Saved.');
    return load();
  }
  async function conflict() {
    setOpen(null);
    setNotice('Someone else changed this account. The list has been refreshed.');
    await load();
  }
  function openLab(id: string, tab: LabTabId = 'overview', form?: FormKind) {
    setLabSnapshot(data?.accounts.find(item => item.id === id) ?? null);
    setLabId(id); setLabTab(tab); setOpen(form ? { id, kind: form } : null); setNotice(''); origin.current = null;
  }
  function closeLab() {
    const id = labId;
    setLabId(null); setOpen(null); setRatingFocus(null);
    // The list stayed mounted, so its scroll position is intact; hand focus back to the row that opened the lab.
    requestAnimationFrame(() => { if (id) cards.current.get(id)?.querySelector<HTMLElement>('h3 button')?.focus({ preventScroll: true }); });
  }
  function filterValues(): AccountFilterValues { return { accountClass, powerAlert, owner, territory, notBuying }; }
  function changeFilters(patch: Partial<AccountFilterValues>) {
    if (patch.accountClass !== undefined) setAccountClass(patch.accountClass);
    if (patch.powerAlert !== undefined) setPowerAlert(patch.powerAlert);
    if (patch.owner !== undefined) setOwner(patch.owner);
    if (patch.territory !== undefined) setTerritory(patch.territory);
    if (patch.notBuying !== undefined) setNotBuying(patch.notBuying);
    setPage(1); setOpen(null);
  }
  function closeFilter() { setFilterOpen(false); filterButton.current?.focus(); }
  function showAccountByName(name: string) {
    setQuery(name); setSearch(name); setPage(1); setMode('all'); setOwner(''); setTerritory(''); setAccountClass(''); setPowerAlert(''); setNotBuying(false); setViewMode('list'); setView('accounts');
  }
  const from = data && data.accounts.length ? (data.page.page - 1) * data.page.pageSize + 1 : 0;
  const to = data ? Math.min(data.page.total, from ? from + data.accounts.length - 1 : 0) : 0;
  const classesNote = accountClassesNote(data?.accounts ?? []);
  // Today every role that opens Accounts can log a visit; roles that cannot would get an "Open" button instead.
  const canLogVisit = data?.canSeeMyActions !== false;
  const showProspects = notBuying && !!data?.canSeeProspects;
  const allMode = mode === 'all';
  const filterChips = !data ? [] : [
    accountClass ? { key: 'class', text: `Class: ${classFilterLabels[accountClass] ?? accountClass}`, clear: () => changeFilters({ accountClass: '' }) } : null,
    data.canSeePowerMap && powerAlert ? { key: 'power', text: `Power Map: ${alertLabel(powerAlert as PowerAlert)}`, clear: () => changeFilters({ powerAlert: '' }) } : null,
    data.canAssign && allMode && owner ? { key: 'owner', text: `Owner: ${data.owners.find(item => item.email === owner)?.name || owner}`, clear: () => changeFilters({ owner: '' }) } : null,
    data.canAssign && allMode && territory ? { key: 'territory', text: `Territory: ${territory === 'none' ? 'No territory' : data.territories.find(item => item.id === territory)?.name ?? territory}`, clear: () => changeFilters({ territory: '' }) } : null,
    showProspects ? { key: 'not-buying', text: 'Not yet buying', clear: () => changeFilters({ notBuying: false }) } : null,
  ].filter(chip => chip !== null);
  const secondary = !data ? null
    : view === 'instrument-signals' && data.canSeeInstruments ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading signals…</p>}><InstrumentSignalsList onBack={() => setView('accounts')} onOpenLab={id => { setView('accounts'); openLab(id, 'instruments'); }} /></Suspense>
    : view === 'my-actions' && data.canSeeMyActions ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading actions…</p>}><MyActions onBack={() => setView('accounts')} /></Suspense>
    : view === 'wallet' && data.canAssign ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading wallet…</p>}><WalletWorkspace initialCustomerId={mapWalletCustomerId ?? initialCustomerId} initialView={initialWalletView} onBack={() => setView('accounts')} onReviewLinks={() => setView('links')} /></Suspense>
    // Not in the header any more (it lives in Growth, Data health); still reached from Wallet and the lab Wallet tab.
    : view === 'links' && data.canAssign ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading customer links…</p>}><CustomerLinks onBack={() => setView('accounts')} /></Suspense>
    : null;
  const inAccounts = !secondary;
  const labRow = labId && data ? data.accounts.find(item => item.id === labId) ?? (labSnapshot?.id === labId ? labSnapshot : null) : null;
  const focusNewLab = useRef(false);
  // After Add customer saves, the new lab page opens on Overview with focus on its heading (it runs after the visit form's own focus).
  useEffect(() => { if (focusNewLab.current && labRow) { focusNewLab.current = false; labRef.current?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true }); } });
  const labTabs: LabTabId[] = labRow && data ? ['overview', 'people', ...(data.canSeeInstruments ? ['instruments' as const] : []), 'visits', ...(data.canAssign ? ['wallet' as const] : [])] : data?.canSeeInstruments && labTab === 'instruments' ? ['instruments'] : [];
  const activeLabTab: LabTabId = labTabs.includes(labTab) ? labTab : labTabs[0] ?? 'overview';
  const labClass = labRow ? classChip(labRow) : null;
  const labChip = labRow && data ? visitChip(labRow, data.today) : null;
  const prompting = !!(labId && visitPrompts[labId]?.contacts.length);
  const labOpen = !!(inAccounts && data && labId && viewMode === 'list' && !showProspects);
  const listInert = labOpen && (!wide || !!ratingFocus || prompting);
  const labPanel = labOpen && data && labId ? <AccountLabPage key={labId} rootRef={labRef} title={labRow?.name ?? 'Lab'} tabs={labTabs} tab={activeLabTab} onTab={setLabTab} onBack={closeLab} focusMode={!!ratingFocus || prompting}>
    {notice ? <output aria-live="polite" className="inline-flex items-center gap-2 rounded-lg border border-sf-success-line bg-sf-success-soft px-3 py-2 text-sm text-sf-success"><CircleCheck aria-hidden="true" size={16} className="shrink-0" />{notice}</output> : null}
    {!labRow ? (activeLabTab === 'instruments' && data.canSeeInstruments ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading instruments…</p>}><InstrumentLab key={labId} customerId={labId} /></Suspense> : <p className="text-sm text-sf-muted">{loading ? 'Loading lab…' : 'This lab is not on the current page. Search for it in the list.'}</p>)
    : prompting ? visitPrompts[labRow.id].contacts.slice(0, 1).map(contact => <div key={`${visitPrompts[labRow.id].visitId}-${contact.id}`}>
      <p className="break-words text-xs text-sf-muted">{accountMetaLine(labRow, mode)}</p>
      <p className="mt-2 break-words font-semibold text-sf-body">{contact.name}{contact.businessRole ? ` · ${contact.businessRole}` : ''}</p>
      <ContactSocial contact={contact} visitId={visitPrompts[labRow.id].visitId} prompt autoOpen
        sequence={visitPrompts[labRow.id].total > 1 ? `After visit · person ${visitPrompts[labRow.id].total - visitPrompts[labRow.id].contacts.length + 1} of ${visitPrompts[labRow.id].total} people met` : undefined}
        onRatingOpenChange={isOpen => { if (isOpen) focusRating(labRow.id, contact.id); }} onCancel={() => finishVisitRating(labRow.id, true)} onComplete={() => finishVisitRating(labRow.id)} busy={busy} onBusy={setBusy} onSaved={async () => { await saved(false); }} />
    </div>)
    : activeLabTab === 'people' ? <AccountPeople row={labRow} today={data.today} ratingContactId={ratingFocus?.accountId === labRow.id ? ratingFocus.contactId : undefined} onRatingFocus={contactId => focusRating(labRow.id, contactId)} actorEmail={data.actorEmail} canSeePowerMap={data.canSeePowerMap} canEraseContacts={data.canEraseContacts} busy={busy} onBusy={setBusy} onConflict={conflict} onSaved={async (duplicatePhone, erased) => { setNotice(erased ? 'Erased contact.' : duplicatePhone ? 'Saved. This phone is already on the account.' : 'Saved.'); await load(); }} />
    : activeLabTab === 'instruments' && data.canSeeInstruments ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading instruments…</p>}><InstrumentLab key={labRow.id} customerId={labRow.id} /></Suspense>
    : activeLabTab === 'visits' ? <AccountVisits row={labRow} />
    : activeLabTab === 'wallet' && data.canAssign ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading growth…</p>}><AccountGrowth key={labRow.id} customerId={labRow.id} customerName={labRow.name} onClose={() => setLabTab('overview')} onLink={() => { closeLab(); setView('links'); }} /></Suspense>
    : <>
      <div className="flex flex-wrap items-center gap-2">{labClass ? <span title={labClass.title} aria-label={labClass.title} className={`max-w-full shrink-0 text-xs ${labClass.className}`}>{labClass.text}</span> : null}{labChip ? <span className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ${labChip.className}`}><labChip.icon aria-hidden="true" size={16} className="shrink-0" />{labChip.text}</span> : null}</div>
      <p className="break-words text-xs text-sf-muted">{accountMetaLine(labRow, mode)}</p>
      {labRow.tallyLedgerState === 'no_ledger' ? <p className="inline-flex items-center gap-1 rounded-lg bg-sf-info-soft px-2 py-1 text-xs text-sf-info"><Info aria-hidden="true" size={16} />Not yet linked to Tally · visits available</p> : null}
      <LocationLine row={labRow} />
      <div className="flex flex-wrap gap-2">
        {(['visit', 'location'] as FormKind[]).filter(kind => kind !== 'location' || data.canAssign || labRow.location?.precision !== 'pin').map(kind => <button key={kind} type="button" disabled={busy} aria-label={`${kind === 'visit' ? 'Log visit now at' : 'Location for'} ${labRow.name} (${labRow.id})`} aria-expanded={open?.id === labRow.id && open.kind === kind} onClick={event => { origin.current = event.currentTarget; setNotice(''); setOpen({ id: labRow.id, kind }); }} className={kind === 'visit' ? `inline-flex items-center justify-center gap-2 ${primaryClass}` : actionClass}>{kind === 'visit' ? <CalendarCheck aria-hidden="true" size={18} className="shrink-0" /> : <MapPin aria-hidden="true" size={18} className="shrink-0" />}{kind === 'visit' ? 'Log visit' : 'Location'}</button>)}
        {data.canSeeProspects ? <button type="button" disabled={busy} aria-label={`Lab size for ${labRow.name} (${labRow.id})`} aria-expanded={open?.id === labRow.id && open.kind === 'lab'} onClick={event => { origin.current = event.currentTarget; setNotice(''); setOpen({ id: labRow.id, kind: 'lab' }); }} className={actionClass}><FlaskConical aria-hidden="true" size={18} className="shrink-0" />Lab size</button> : null}
        {data.canAssign ? <button type="button" disabled={busy} aria-label={`Owner for ${labRow.name} (${labRow.id})`} aria-expanded={open?.id === labRow.id && open.kind === 'owner'} onClick={event => { origin.current = event.currentTarget; setNotice(''); setOpen({ id: labRow.id, kind: 'owner' }); }} className={actionClass}><UserCog aria-hidden="true" size={18} className="shrink-0" />Owner</button> : null}
      </div>
      {open?.id === labRow.id && !ratingFocus ? open.kind === 'lab' ? <AccountLabSize key={labRow.id} row={labRow} financial={data.canAssign} onCancel={cancel} onSaved={() => { setOpen(null); setNotice('Lab size saved.'); }} /> : <AccountForm key={`${labRow.id}-${open.kind}`} row={labRow} kind={open.kind} data={data} onCancel={cancel} onSaved={saved} onConflict={conflict} onBusy={setBusy} onVisitLogged={(visitId, contactIds) => {
        const contacts = labRow.appContacts.filter(contact => contactIds.includes(contact.id));
        setOpen(null);
        if (!contacts.length) return;
        ratingOrigin.current = null;
        setVisitPrompts(current => ({ ...current, [labRow.id]: { visitId, contacts, total: contacts.length } }));
        setRatingFocus({ accountId: labRow.id, contactId: contacts[0].id });
      }} /> : null}
    </>}
  </AccountLabPage> : null;
  const onMoreKeyDown = (event: { key: string }) => { if (moreOpen && event.key === 'Escape') { setMoreOpen(false); moreButton.current?.focus(); } };
  return <div className="h-full overflow-y-auto bg-sf-page"><section aria-label="Accounts" className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
    <header className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-bold text-sf-strong">Accounts</h2>
      {data && inAccounts && viewMode === 'list' && !showProspects ? <span className="text-xs text-sf-muted">{countLabel(data.page.total, 'account', 'accounts')}</span> : null}
      {data && inAccounts && !ratingFocus ? <>
        {viewMode === 'list' ? <button ref={addCustomerButton} type="button" className={`max-sm:hidden ${actionClass}`} disabled={busy || addingCustomer} aria-expanded={addingCustomer} onClick={() => { setAddingCustomer(true); setOpen(null); setNotice(''); }}><UserPlus aria-hidden="true" size={18} />Add customer</button> : null}
        <fieldset aria-label="Accounts layout" className="m-0 inline-flex min-w-0 rounded-xl border border-sf-line-soft bg-sf-soft-0 p-1">{([['list', 'List', List], ['map', 'Map', MapIcon]] as const).map(([value, label, Icon]) => <button key={value} type="button" disabled={busy || addingCustomer} aria-pressed={viewMode === value} onClick={() => setViewMode(value)} className={`${buttonClass} inline-flex items-center gap-1 ${viewMode === value ? 'bg-sf-brand text-sf-soft-0' : ''}`}><Icon aria-hidden="true" size={16} className="shrink-0" />{label}</button>)}</fieldset>
        {viewMode === 'list' ? <div className="relative">
          <button ref={filterButton} type="button" className={actionClass} disabled={busy || addingCustomer} aria-haspopup="dialog" aria-expanded={filterOpen} onClick={() => setFilterOpen(value => !value)}><ListFilter aria-hidden="true" size={18} className="shrink-0" />Filter{filterChips.length ? <span aria-hidden="true" className="rounded-full bg-sf-brand px-1.5 text-xs text-sf-soft-0">{filterChips.length}</span> : null}</button>
          {filterOpen ? <AccountFilterSheet idPrefix={`${prefix}-filter`} busy={busy} values={filterValues()} onChange={changeFilters} onClear={() => { changeFilters({ accountClass: '', powerAlert: '', owner: '', territory: '', notBuying: false }); }} onClose={closeFilter}
            powerOptions={data.canSeePowerMap ? powerAlerts.map(alert => ({ value: alert, label: alertLabel(alert) })) : undefined}
            owners={data.owners.map(item => ({ value: item.email, label: item.name || item.email }))} territories={data.territories.map(item => ({ value: item.id, label: item.name }))}
            showOwnerTerritory={data.canAssign && allMode} showNotBuying={!!data.canSeeProspects} /> : null}
        </div> : null}
        {data.canSeeMyActions || data.canAssign || viewMode === 'list' ? <div className={data.canSeeMyActions || data.canAssign ? 'relative' : 'relative sm:hidden'}>
          <button ref={moreButton} type="button" className={actionClass} disabled={busy || addingCustomer} aria-label="More account views" aria-haspopup="true" aria-expanded={moreOpen} onKeyDown={onMoreKeyDown} onClick={() => setMoreOpen(value => !value)}><Ellipsis aria-hidden="true" size={18} className="shrink-0" />More</button>
          {moreOpen ? <>
            <div aria-hidden="true" className="fixed inset-0 z-40" onClick={() => setMoreOpen(false)} />
            <div className="absolute right-0 top-full z-50 mt-2 w-48 space-y-1 rounded-xl border border-sf-line-soft bg-sf-soft-0 p-2 shadow-lg">
              {viewMode === 'list' ? <button type="button" className={`${buttonClass} w-full text-left sm:hidden`} disabled={busy || addingCustomer} onKeyDown={onMoreKeyDown} onClick={() => { setMoreOpen(false); setAddingCustomer(true); setOpen(null); setNotice(''); }}>Add customer</button> : null}
              {data.canSeeMyActions ? <button type="button" className={`${buttonClass} w-full text-left`} onKeyDown={onMoreKeyDown} onClick={() => { setMoreOpen(false); setView('my-actions'); }}>My actions</button> : null}
              {data.canAssign ? <button type="button" className={`${buttonClass} w-full text-left`} onKeyDown={onMoreKeyDown} onClick={() => { setMoreOpen(false); setView('wallet'); }}>Wallet</button> : null}
            </div>
          </> : null}
        </div> : null}
      </> : null}
    </header>
    {secondary ?? (viewMode === 'map' && data ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading map…</p>}><CustomerMap financial={data.canAssign} initialCustomerId={initialCustomerId} onBack={() => setViewMode('list')} onOpenOrder={onOpenOrder} onOrder={onNewOrder} onPlan={id => { setMapWalletCustomerId(id); setViewMode('list'); setView('wallet'); }} onContacts={(_id, name) => showAccountByName(name)} /></Suspense> : <div className={labOpen ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(24rem,30rem)] lg:items-start lg:gap-4' : undefined}>
    <div inert={listInert} aria-hidden={listInert ? true : undefined} className="min-w-0 space-y-4">
    {data?.canSeeMyActions && !ratingFocus && !showProspects ? <Suspense fallback={null}><ThisWeek refreshKey={labId ?? ''} onOpenSignals={() => setView('instrument-signals')} onOpen={week => {
      if (week.button === 'log_visit') openLab(week.customerId, 'overview', 'visit');
      else if (week.button === 'open_action') setView('my-actions');
      else openLab(week.customerId, 'instruments');
    }} /></Suspense> : null}
    {addingCustomer ? <NewVisitCustomer onBusy={setBusy} onCancel={() => { restoreAddCustomerFocus.current = true; setAddingCustomer(false); }} onCreated={customer => {
      setAddingCustomer(false); setMode('all'); setQuery(customer.name); setSearch(customer.name); setPage(1); setOwner(''); setTerritory(''); setAccountClass(''); setPowerAlert(''); setNotBuying(false);
      focusNewLab.current = true; setLabSnapshot(null); setLabId(customer.customerId); setLabTab('overview'); setOpen({ id: customer.customerId, kind: 'visit' }); setNotice('Customer saved. Log the visit below.');
    }} /> : null}
    <div hidden={!!ratingFocus}>
    <div className="flex flex-wrap items-end gap-3">
      <div aria-label="Account scope" className="inline-flex rounded-xl border border-sf-line-soft bg-sf-soft-0 p-1">{(['mine', 'all'] as const).map(value => <button key={value} type="button" disabled={busy} aria-pressed={mode === value} onClick={() => changeMode(value)} className={`${buttonClass} ${mode === value ? 'bg-sf-brand text-sf-soft-0' : ''}`}>{value === 'mine' ? 'Mine' : 'All'}</button>)}</div>
      <div className="min-w-0 flex-1 basis-44"><label htmlFor={`${prefix}-search`} className="text-xs text-sf-muted">Search accounts</label><input id={`${prefix}-search`} value={query} disabled={busy} onChange={event => setQuery(event.target.value)} maxLength={120} placeholder="Name or town" className={inputClass} /></div>
    </div>
    {filterChips.length ? <ul aria-label="Active filters" className="mt-2 flex flex-wrap gap-2">{filterChips.map(chip => <li key={chip.key}><button type="button" disabled={busy} aria-label={`Clear ${chip.text}`} onClick={chip.clear} className={chipClass}>{chip.text}<X aria-hidden="true" size={16} className="shrink-0" /></button></li>)}</ul> : null}
    {classesNote && !showProspects ? <p className="mt-2 text-xs text-sf-muted">{classesNote}</p> : null}
    </div>
    {!labOpen ? <output aria-live="polite" className={notice ? 'inline-flex items-center gap-2 rounded-lg border border-sf-success-line bg-sf-success-soft px-3 py-2 text-sm text-sf-success' : 'block text-sm text-sf-body'}>{notice ? <CircleCheck aria-hidden="true" size={16} className="shrink-0" /> : null}{notice}</output> : null}
    {showProspects && data ? <Suspense fallback={<p className="text-sm text-sf-muted">Loading prospects…</p>}><ProspectsView financial={data.canAssign} onBack={() => setNotBuying(false)} onOpenOrder={onOpenOrder} onOrder={onNewOrder} onPlan={id => { setMapWalletCustomerId(id); setNotBuying(false); setView('wallet'); }} onContacts={(_id, name) => showAccountByName(name)} /></Suspense> : <>
    {loading ? <p className="text-sm text-sf-muted">Loading accounts…</p> : null}
    {error ? <div role="alert" className="rounded-lg border border-sf-danger-line bg-sf-danger-soft px-3 py-2 text-sm text-sf-danger"><p className="inline-flex items-center gap-2"><CircleAlert aria-hidden="true" size={16} className="shrink-0" />{error}</p><button type="button" className={buttonClass} onClick={() => void load()}>Retry</button></div> : null}
    {data && !error ? <>
      {!loading && !data.accounts.length ? <div className="rounded-xl border border-sf-line-soft bg-sf-soft-0 p-4 text-sm text-sf-body"><p>{mode === 'mine' ? 'No accounts are assigned to you yet.' : 'No accounts match.'}</p>{mode === 'mine' ? <button type="button" className={`${buttonClass} mt-3`} onClick={() => changeMode('all')}>Show all accounts</button> : null}</div> : null}
      <ul aria-label="Accounts" className="space-y-3">{data.accounts.map(row => {
        const line = accountRowLine(row, data.today);
        return <li key={row.id} ref={element => { if (element) cards.current.set(row.id, element); else cards.current.delete(row.id); }} aria-current={labId === row.id ? 'true' : undefined} className={`relative min-w-0 cursor-pointer rounded-xl border bg-sf-soft-0 p-4 ${labId === row.id ? 'border-sf-brand' : 'border-sf-line-soft'}`}>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h3 tabIndex={-1} className="break-words font-bold text-sf-strong"><button type="button" onClick={() => openLab(row.id)} className="min-h-11 max-w-full text-left after:absolute after:inset-0 [overflow-wrap:anywhere]">{row.name}</button></h3>
              <p className="break-words text-xs text-sf-muted">{line.lead}{line.lead && line.visit ? ' · ' : ''}{line.visit ? <span className={line.overdue ? 'font-semibold text-sf-danger' : undefined}>{line.visit}</span> : null}</p>
            </div>
            {canLogVisit
              ? <button type="button" disabled={busy} aria-label={`Log visit for ${row.name} (${row.id})`} onClick={event => { event.stopPropagation(); openLab(row.id, 'overview', 'visit'); }} className={`relative z-10 inline-flex shrink-0 items-center justify-center gap-2 ${primaryClass}`}><CalendarCheck aria-hidden="true" size={18} className="shrink-0" />Log visit</button>
              : <button type="button" disabled={busy} aria-label={`Open ${row.name} (${row.id})`} onClick={event => { event.stopPropagation(); openLab(row.id); }} className={`relative z-10 shrink-0 ${buttonClass}`}>Open</button>}
          </div>
        </li>;
      })}</ul>
      <div hidden={!!ratingFocus}>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-sf-muted"><span>Showing {from}–{to} of {data.page.total}</span><div className="flex gap-2">
        {page > 1 ? <button type="button" disabled={loading || busy} className={buttonClass} onClick={() => { setPage(page - 1); setOpen(null); }}>Previous</button> : null}
        {page * data.page.pageSize < data.page.total ? <button type="button" disabled={loading || busy} className={buttonClass} onClick={() => { setPage(page + 1); setOpen(null); }}>Next</button> : null}
      </div></div>
      </div>
    </> : null}
    </>}
    </div>
    {labPanel}
    </div>)}
  </section></div>;
}

function AccountLabSize({ row, financial, onCancel, onSaved }: {
  row: AccountRow; financial: boolean; onCancel: () => void; onSaved: () => void;
}) {
  const [sheet, setSheet] = useState<CustomerSheetData | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void readCustomerMap(`/api/customer-map?customer=${encodeURIComponent(row.id)}`, parseCustomerSheet, controller.signal).then(value => {
      if (value.customerId !== row.id) throw new Error('Unexpected customer');
      if (!controller.signal.aborted) setSheet(value);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [row.id, revision]);
  return <div className="mt-4 space-y-3 border-t border-sf-line-soft pt-4">
    {error ? <div role="alert" className="space-y-2"><p>Lab size could not be loaded.</p><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={() => { setError(false); setRevision(n => n + 1); }}>Retry</button><button type="button" className={buttonClass} onClick={onCancel}>Cancel</button></div></div> : sheet ? sheet.labProfileOptions ? <LabSizeCard customerId={row.id} labProfile={sheet.labProfile} labSize={sheet.labSize} totalOnly={sheet.labProfileTotalOnly} options={sheet.labProfileOptions} suggestions={sheet.labSuggestions} canAddTest={sheet.labCanAddTest === true} financial={financial} startEditing onCancel={onCancel} onSaved={onSaved} onChanged={() => setRevision(n => n + 1)} /> : <LabSizeEditor customerId={row.id} labSize={sheet.labSize} financial={financial} startEditing onCancel={onCancel} onSaved={onSaved} /> : <p>Loading lab size…</p>}
  </div>;
}

function AccountForm({ row, kind, data, onCancel, onSaved, onConflict, onBusy, onVisitLogged }: {
  row: AccountRow; kind: Exclude<FormKind, 'lab' | 'growth' | 'instruments'>; data: AccountsResponse; onCancel: () => void;
  onSaved: (keepOpen: boolean) => Promise<AccountsResponse | null>; onConflict: () => Promise<void>; onBusy: (value: boolean) => void;
  onVisitLogged: (visitId: string, contactIds: string[]) => void;
}) {
  const prefix = useId();
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [visitedOn, setVisitedOn] = useState(data.today);
  const [outcome, setOutcome] = useState<VisitOutcome>('met');
  const [metContactIds, setMetContactIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [nextVisitOn, setNextVisitOn] = useState('');
  const [visitReason, setVisitReason] = useState<VisitReasonPickerValue>(emptyVisitReason); const [visitReasonError, setVisitReasonError] = useState(false);
  const [precision, setPrecision] = useState<'pin' | 'town'>(row.location?.precision ?? 'pin');
  const [pin, setPin] = useState(row.location?.precision === 'pin' ? `${row.location.latitude}, ${row.location.longitude}` : '');
  const [town, setTown] = useState(row.location?.town ?? '');
  const [ownerEmail, setOwnerEmail] = useState(row.owner?.email ?? data.owners[0]?.email ?? '');
  const [territoryId, setTerritoryId] = useState(row.owner?.territoryId ?? data.territories[0]?.id ?? '');
  const [newTerritory, setNewTerritory] = useState('');
  const parsed = parseLocationInput(pin);
  useEffect(() => { form.current?.querySelector<HTMLElement>('input, select, textarea')?.focus(); }, []);
  async function post(body: Record<string, unknown>, keepOpen = false) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); onBusy(true); setError('');
    const fingerprint = JSON.stringify(body);
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const response = await fetch('/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idempotencyKey: pending.current.key }) });
      if (response.status === 409) { pending.current = null; await onConflict(); return; }
      const result = await readJsonBody<{ error?: string; visitId?: string }>(response);
      if (!response.ok) {
        setError(response.status === 403 && body.action === 'set_location' ? 'Only management can move a pin.' : result.error || 'Not saved. Please try again.');
        // A gateway failure can arrive after the database committed. Retrying
        // the same form must recover its stored result, not create another visit.
        if (response.status < 500 && response.status !== 408 && response.status !== 429) pending.current = null;
        return;
      }
      pending.current = null;
      if (body.action === 'log_visit' && result.visitId && metContactIds.length) onVisitLogged(result.visitId, metContactIds);
      const refreshed = await onSaved(keepOpen);
      if (keepOpen) {
        const created = refreshed?.territories.find(item => item.name === newTerritory.trim());
        if (created) setTerritoryId(created.id);
        setNewTerritory('');
      }
    } catch { setError('Not saved. Check the connection and try again.'); }
    finally { inFlight.current = false; setBusy(false); onBusy(false); }
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (kind === 'visit') { if (visitReasonMissingSource(visitReason)) { setVisitReasonError(true); return; } const reason = visitReasonPayload(visitReason); void post({ action: 'log_visit', customerId: row.id, visitedOn, outcome, ...(row.appContacts.length ? { metContactIds } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(nextVisitOn ? { nextVisitOn } : {}), ...(reason ? { reason } : {}) }); }
    if (kind === 'location') {
      if (row.location?.precision === 'pin' && !data.canAssign) { setError('Only management can move a pin.'); return; }
      if (precision === 'pin' && !parsed.ok) { setError(pinError); return; }
      void post({ action: 'set_location', customerId: row.id, expectedVersion: row.location?.version ?? null,
        ...(precision === 'pin' && parsed.ok ? { precision, latitude: parsed.latitude, longitude: parsed.longitude, source: parsed.source } : { precision: 'town', town: town.trim(), source: 'town' }) });
    }
    if (kind === 'owner') void post({ action: 'assign_account', customerId: row.id, ownerEmail, territoryId, expectedVersion: row.owner?.version ?? null });
  }
  return <form ref={form} aria-label={kind === 'visit' ? 'Log visit' : kind === 'location' ? 'Account location' : 'Account owner'} onSubmit={submit} className="mt-4 space-y-3 border-t border-sf-line-soft pt-4">
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      {kind === 'visit' ? <>
        <div className="block"><label htmlFor={`${prefix}-date`} className="text-sm text-sf-body">Date</label><input id={`${prefix}-date`} type="date" required value={visitedOn} min={addAccountDays(data.today, -30)} max={data.today} onChange={event => setVisitedOn(event.target.value)} className={inputClass} /></div>
        {row.appContacts.length ? <fieldset className="min-w-0"><legend className="text-sm text-sf-body">Who did you meet?</legend><div className="flex flex-wrap gap-x-4">{row.appContacts.map(contact => <label key={contact.id} className="flex min-h-11 min-w-0 items-center gap-2 break-words text-sm text-sf-body"><input type="checkbox" aria-label={`Met ${contact.name} for ${row.name} (${contact.id})`} checked={metContactIds.includes(contact.id)} onChange={event => setMetContactIds(ids => event.target.checked ? [...ids, contact.id] : ids.filter(id => id !== contact.id))} />{contact.name}{contact.businessRole ? ` · ${contact.businessRole}` : ''}</label>)}</div></fieldset> : null}
        <fieldset><legend className="text-sm text-sf-body">Outcome</legend><div className="flex flex-wrap gap-x-4">{(Object.entries(outcomes) as [VisitOutcome, string][]).map(([value, label]) => <label key={value} className="flex min-h-11 items-center gap-2 text-sm text-sf-body"><input type="radio" name={`${prefix}-outcome`} value={value} checked={outcome === value} onChange={() => setOutcome(value)} />{label}</label>)}</div></fieldset>
        <div className="block"><label htmlFor={`${prefix}-note`} className="text-sm text-sf-body">Note</label><textarea id={`${prefix}-note`} maxLength={500} value={note} onChange={event => setNote(event.target.value)} className={`${inputClass} py-2`} /></div>
        <div className="block"><label htmlFor={`${prefix}-next`} className="text-sm text-sf-body">Next visit</label><input id={`${prefix}-next`} type="date" min={visitedOn ? addAccountDays(visitedOn, 1) : undefined} value={nextVisitOn} onChange={event => setNextVisitOn(event.target.value)} className={inputClass} /></div>
        <div className="flex flex-wrap gap-2">{[7, 14, 30].map(days => <button key={days} type="button" disabled={!visitedOn} className={`${buttonClass} rounded-full`} onClick={() => setNextVisitOn(addAccountDays(visitedOn, days))}>+{days} days</button>)}</div>
        <VisitReasonPicker value={visitReason} onChange={next => { setVisitReason(next); setVisitReasonError(false); }} error={visitReasonError} disabled={busy} idPrefix={prefix} />
      </> : null}
      {kind === 'location' ? <>
        <fieldset><legend className="text-sm text-sf-body">Location</legend><div className="flex gap-4">{(['pin', 'town'] as const).map(value => <label key={value} className="flex min-h-11 items-center gap-2 text-sm text-sf-body"><input type="radio" name={`${prefix}-precision`} checked={precision === value} onChange={() => { setPrecision(value); setError(''); }} />{value === 'pin' ? 'Pin' : 'Town'}</label>)}</div></fieldset>
        {precision === 'pin' ? <><div className="block"><label htmlFor={`${prefix}-pin`} className="text-sm text-sf-body">Google Maps link or lat, long</label><input id={`${prefix}-pin`} value={pin} onChange={event => { setPin(event.target.value); setError(''); }} className={inputClass} /></div>{parsed.ok ? <><p className="text-sm text-sf-muted">{parsed.latitude}, {parsed.longitude}</p>{!isInsideMarketArea(Number(parsed.latitude), Number(parsed.longitude)) ? <p className="flex items-start gap-1 text-sm text-sf-warning"><TriangleAlert aria-hidden="true" size={16} className="shrink-0" />This pin is outside the five-district market area ({MARKET_AREA.name}). Check the link before saving.</p> : null}</> : pin ? <p className="text-sm text-sf-danger">{pinError}</p> : null}</> : <div className="block"><label htmlFor={`${prefix}-town`} className="text-sm text-sf-body">Town</label><input id={`${prefix}-town`} required minLength={2} maxLength={80} value={town} onChange={event => setTown(event.target.value)} className={inputClass} /></div>}
      </> : null}
      {kind === 'owner' ? <>
        <div className="block"><label htmlFor={`${prefix}-owner`} className="text-sm text-sf-body">Owner</label><select id={`${prefix}-owner`} required value={ownerEmail} onChange={event => setOwnerEmail(event.target.value)} className={inputClass}><option value="">Select owner</option>{data.owners.map(item => <option key={item.email} value={item.email}>{item.name || item.email}</option>)}</select></div>
        <div className="block"><label htmlFor={`${prefix}-territory`} className="text-sm text-sf-body">Territory</label><select id={`${prefix}-territory`} required value={territoryId} onChange={event => setTerritoryId(event.target.value)} className={inputClass}><option value="">Select territory</option>{data.territories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
        <div className="flex flex-wrap items-end gap-2"><div className="min-w-0 flex-1 basis-40"><label htmlFor={`${prefix}-new`} className="text-xs text-sf-muted">New territory</label><input id={`${prefix}-new`} maxLength={80} value={newTerritory} onChange={event => setNewTerritory(event.target.value)} className={inputClass} /></div><button type="button" disabled={newTerritory.trim().length < 2} className={buttonClass} onClick={() => void post({ action: 'create_territory', name: newTerritory.trim() }, true)}>New territory</button></div>
      </> : null}
    </fieldset>
    {error ? <p role="alert" className="inline-flex items-center gap-2 rounded-lg border border-sf-danger-line bg-sf-danger-soft px-3 py-2 text-sm text-sf-danger"><CircleAlert aria-hidden="true" size={16} className="shrink-0" />{error}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Save'}</button><button type="button" disabled={busy} className={buttonClass} onClick={onCancel}>Cancel</button></div>
  </form>;
}
