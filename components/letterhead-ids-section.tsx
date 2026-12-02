'use client';

import { useEffect, useRef, useState } from 'react';
import { LETTERHEAD_EMAIL_PATTERN, parseLetterheadIds, validateLetterheadIdsCommand, type LetterheadIds } from '@/lib/letterhead-ids';
import { readJsonResponse } from '@/lib/http-json';

const inputClass = 'mt-2 min-h-11 w-full min-w-0 rounded-xl border border-sf-line px-3 font-normal';
const primaryClass = 'min-h-11 rounded-xl bg-sf-ink px-5 font-bold text-white disabled:opacity-50';

export function LetterheadIdsSection({ isAdministrator }: { isAdministrator: boolean }) {
  const [draft, setDraft] = useState<LetterheadIds | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [pendingBody, setPendingBody] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [emailChecked, setEmailChecked] = useState(false);
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  const invalidEmail = !!draft?.email.trim() && !LETTERHEAD_EMAIL_PATTERN.test(draft.email.trim());

  function load() {
    if (inFlight.current) return;
    inFlight.current = true;
    void fetch('/api/letterhead/ids', { cache: 'no-store', signal: AbortSignal.timeout(15000) })
      .then(async response => parseLetterheadIds(await readJsonResponse(response)))
      .then(value => {
        setDraft(value);
        setConflict(false);
        setPendingBody(null);
        setEmailChecked(false);
        setLoadState('ready');
      }).catch(() => { setLoadState('error'); })
      .finally(() => { inFlight.current = false; });
  }
  useEffect(() => { load(); }, []);

  function reload() {
    if (inFlight.current) return;
    setLoadState('loading');
    setMessage('');
    load();
  }

  async function save() {
    if (!isAdministrator || inFlight.current || !draft || conflict) return;
    setEmailChecked(true);
    const command = pendingBody ? null : validateLetterheadIdsCommand({ action: 'set_letterhead_ids', payload: {
      idempotencyKey: crypto.randomUUID(), expectedVersion: draft.version, dlNumber: draft.dlNumber, email: draft.email,
    } });
    if (!pendingBody && !command) { setMessage('Check the highlighted fields'); return; }
    const body = pendingBody ?? JSON.stringify(command);
    inFlight.current = true;
    setBusy(true);
    setPendingBody(body);
    setMessage('');
    try {
      const response = await fetch('/api/letterhead/ids', { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(15000) });
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      if (!response.ok && !retryable) setPendingBody(null);
      if (response.status === 409) {
        setConflict(true);
        setMessage('Someone else changed the letterhead. Reload to see it.');
        return;
      }
      setDraft(parseLetterheadIds(await readJsonResponse(response, 'DL number and email could not be saved')));
      setPendingBody(null);
      setEmailChecked(false);
      setMessage('Saved.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'DL number and email could not be saved'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function change(values: Partial<Pick<LetterheadIds, 'dlNumber' | 'email'>>) {
    setDraft(current => current && { ...current, ...values });
    setMessage('');
  }

  return <section className="mt-6 min-w-0 border-t border-sf-line pt-4" aria-labelledby="letterhead-ids-heading">
    <h3 id="letterhead-ids-heading" className="font-bold text-sf-label">DL number and email</h3>
    {loadState === 'loading' && <p className="mt-3 text-sm">Loading DL number and email…</p>}
    {loadState === 'error' && <div className="mt-3"><p role="alert">{"Couldn't load DL number and email."}</p><button type="button" className={primaryClass} onClick={reload}>Retry</button></div>}
    {loadState === 'ready' && draft && <form noValidate className="mt-4 grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy || pendingBody !== null || conflict} className="grid min-w-0 gap-3 text-sm text-sf-label disabled:opacity-70">
        <legend className="sr-only">DL number and email</legend>
        <div><label htmlFor="letterhead-dl-number" className="font-bold">Drug licence (DL) number</label><input id="letterhead-dl-number" type="text" maxLength={120} autoCapitalize="characters" spellCheck={false} readOnly={!isAdministrator} value={draft.dlNumber} className={inputClass} onChange={event => change({ dlNumber: event.target.value })} /></div>
        <div><label htmlFor="letterhead-email" className="font-bold">Email</label><input id="letterhead-email" type="email" maxLength={120} readOnly={!isAdministrator} value={draft.email} className={inputClass} onChange={event => change({ email: event.target.value })} onBlur={() => setEmailChecked(true)} aria-invalid={emailChecked && invalidEmail} aria-describedby={emailChecked && invalidEmail ? 'letterhead-email-error' : undefined} />
          {emailChecked && invalidEmail && <p id="letterhead-email-error" className="mt-1 text-sf-danger">Enter an email like name@example.com</p>}</div>
      </fieldset>
      {message && (message === 'Saved.' ? <output className="text-sm">{message}</output> : <p role="alert" className="text-sm [overflow-wrap:anywhere]">{message}</p>)}
      {conflict ? <button type="button" className={primaryClass} onClick={reload}>Reload</button> : isAdministrator && <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : pendingBody ? 'Retry' : 'Save DL and email'}</button>}
    </form>}
  </section>;
}
