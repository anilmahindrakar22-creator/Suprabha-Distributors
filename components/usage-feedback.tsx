'use client';

import { useId, useState } from 'react';
import { flushUsage, recordUsage } from '@/lib/usage-client';

export function UsageFeedback({ screen, onClose }: { screen: string; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const id = useId();
  return <div className="shrink-0 border-b border-sf-line-soft p-4">
    <div className="max-w-[640px] space-y-2 text-sm">
      {sent ? <output>Thanks — sent to management.</output> : <>
        <label htmlFor={id} className="block font-semibold">What went wrong?</label>
        <textarea id={id} maxLength={500} rows={3} value={note} onChange={event => setNote(event.target.value)} className="w-full rounded-lg border border-sf-line-soft p-2" />
        <button type="button" disabled={!note.trim()} onClick={() => { recordUsage('feedback', screen, { note: note.trim().slice(0, 500) }); flushUsage(); setSent(true); }} className="min-h-11 rounded-lg bg-sf-ink px-4 font-bold text-white disabled:opacity-50">Send</button>
      </>}
      <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-4 font-bold">Close</button>
    </div>
  </div>;
}
