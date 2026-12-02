'use client';

import { useId, useState } from 'react';
import { sendFeedback } from '@/lib/usage-client';

export function UsageFeedback({ screen, onClose }: { screen: string; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const id = useId();
  return <div className="shrink-0 border-b border-sf-line-soft p-4">
    <div className="max-w-[640px] space-y-2 text-sm">
      {status === 'sent' ? <output>Thanks — sent to management.</output> : <>
        <label htmlFor={id} className="block font-semibold">What went wrong?</label>
        <textarea id={id} maxLength={500} rows={3} value={note} onChange={event => setNote(event.target.value)} className="w-full rounded-lg border border-sf-line-soft p-2" />
        {status === 'failed' && <p role="alert">{"Couldn't send. Please try again."}</p>}
        <button type="button" disabled={!note.trim() || status === 'sending'} onClick={async () => { setStatus('sending'); const ok = await sendFeedback(screen, note); setStatus(ok ? 'sent' : 'failed'); }} className="min-h-11 rounded-lg bg-sf-ink px-4 font-bold text-white disabled:opacity-50">{status === 'sending' ? 'Sending…' : 'Send'}</button>
      </>}
      <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-4 font-bold">Close</button>
    </div>
  </div>;
}
